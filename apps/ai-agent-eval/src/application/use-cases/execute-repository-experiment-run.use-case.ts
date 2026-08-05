import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  type CommandExecution,
  type SpawnResult,
  MAX_LOG_LINES,
  expandCommand,
  shellArgs,
  shellExecutable,
  spawnCommand,
} from "./shared/command-runner";
import type {
  RegisteredExperimentRepository,
  RepositoryExperimentCaseComparison,
  RepositoryExperimentCommand,
  RepositoryExperimentComparison,
  RepositoryExperimentDefinition,
  RepositoryExperimentGuardrailConfig,
  RepositoryExperimentGuardrailResult,
  RepositoryExperimentResult,
  RepositoryExperimentRun,
  RepositoryExperimentRunVariant,
  RepositoryExperimentServer,
} from "../../domain/repository-experiments";
import type { CompareVersionsUseCase } from "./compare-versions.use-case";
import {
  buildPairedScoreDiffs,
  pairedComparisonStats,
  type PairedComparisonStats,
} from "../../domain/comparison-stats";
import { getRepositoryExperiment } from "../../infrastructure/repositories/experiment-discovery";
import {
  appendRepositoryExperimentLog,
  getRepositoryExperimentResultPath,
  saveRepositoryExperimentCaseComparisons,
  saveRepositoryExperimentComparison,
  saveRepositoryExperimentGuardrails,
  saveRepositoryExperimentRun,
  saveRepositoryExperimentVariant,
  saveRepositoryExperimentVariantResult,
} from "../../infrastructure/persistence/repository-experiment-run.store";

type ExecuteRepositoryExperimentRunInput = {
  repository: RegisteredExperimentRepository;
  run: RepositoryExperimentRun;
  compareVersions?: CompareVersionsUseCase;
};

type StartedServer = {
  child: ChildProcess | null;
  baseUrl: string;
  logs: SpawnResult["logs"];
};

const DEFAULT_TIMEOUT_MS = 45 * 60 * 1000;
const DEFAULT_READY_TIMEOUT_MS = 90 * 1000;

export class ExecuteRepositoryExperimentRunUseCase {
  async execute(input: ExecuteRepositoryExperimentRunInput): Promise<void> {
    const { repository } = input;
    let run = input.run;

    try {
      const detail = await getRepositoryExperiment(repository, run.experimentId);
      if (!detail) {
        throw new Error(`Experiment not found: ${run.experimentId}`);
      }
      const evalCommand = resolveEvalCommand(detail.experiment);

      run = {
        ...run,
        status: "running",
        startedAt: new Date().toISOString(),
        errorMessage: null,
      };
      await saveRepositoryExperimentRun(run);

      const completedVariants: RepositoryExperimentRunVariant[] = [];
      for (const variant of run.variants) {
        const executed = await this.executeVariant({
          repository,
          run,
          experiment: detail.experiment,
          variant,
          evalCommand,
        });
        completedVariants.push(executed);
        run = replaceVariant(run, executed);
        await saveRepositoryExperimentRun(run);
        if (executed.status === "failed") {
          throw new Error(
            `${executed.label} variant failed: ${executed.errorMessage}`,
          );
        }
      }

      const [baseline, candidate] = completedVariants;
      if (!baseline?.result || !candidate?.result) {
        throw new Error("Experiment requires completed baseline and candidate results");
      }

      const { comparison, caseComparisons, guardrails } = compareExperimentResults({
        experiment: detail.experiment,
        baseline: baseline.result,
        candidate: candidate.result,
      });

      await saveRepositoryExperimentComparison(run.id, comparison);
      await saveRepositoryExperimentCaseComparisons(run.id, caseComparisons);
      await saveRepositoryExperimentGuardrails(run.id, guardrails);

      run = {
        ...run,
        variants: run.variants.map((variant) => {
          if (variant.variantId === baseline.variantId) return baseline;
          if (variant.variantId === candidate.variantId) return candidate;
          return variant;
        }),
        status: "completed",
        comparison,
        caseComparisons,
        guardrailResults: guardrails,
        completedAt: new Date().toISOString(),
      };
      await saveRepositoryExperimentRun(run);
    } catch (err) {
      run = {
        ...run,
        status: "failed",
        completedAt: new Date().toISOString(),
        errorMessage: err instanceof Error ? err.message : String(err),
      };
      await saveRepositoryExperimentRun(run);
    } finally {
      if (!run.keepWorktrees) {
        await cleanupWorktrees(repository.path, run).catch(() => undefined);
      }
    }
  }

  private async executeVariant(input: {
    repository: RegisteredExperimentRepository;
    run: RepositoryExperimentRun;
    experiment: RepositoryExperimentDefinition;
    variant: RepositoryExperimentRunVariant;
    evalCommand: RepositoryExperimentCommand;
  }): Promise<RepositoryExperimentRunVariant> {
    const startedAt = new Date().toISOString();
    let variant: RepositoryExperimentRunVariant = {
      ...input.variant,
      status: "running",
      startedAt,
      errorMessage: null,
      logs: [],
    };
    let server: StartedServer | null = null;

    try {
      const worktreePath = await prepareWorktree({
        repositoryPath: input.repository.path,
        runId: input.run.id,
        variantId: variant.variantId,
        gitSha: variant.gitSha,
      });
      const serverUrl = input.experiment.server
        ? serverUrlFor(input.run.id, variant.variantId, variant.gitSha)
        : null;
      const resultPath = getRepositoryExperimentResultPath(
        input.run.id,
        variant.variantId,
      );
      const env = variantEnv({
        run: input.run,
        experiment: input.experiment,
        variant,
        serverUrl,
        resultPath,
      });

      variant = {
        ...variant,
        worktreePath,
        serverUrl,
        resultPath,
        command: input.evalCommand.command,
      };
      await saveRepositoryExperimentVariant(input.run.id, variant);

      if (input.experiment.prepare) {
        const prepare = resolveCommand(worktreePath, input.experiment.prepare, env, DEFAULT_TIMEOUT_MS);
        const prepareResult = await spawnCommand(prepare, env);
        await persistLogs(input.run.id, variant.variantId, prepareResult.logs);
        variant = { ...variant, logs: mergeLogs(variant.logs, prepareResult.logs) };
        if (prepareResult.exitCode !== 0) {
          throw new Error(`prepare command exited with code ${prepareResult.exitCode}`);
        }
      }

      if (input.experiment.server && serverUrl) {
        server = await startServerAndWait({
          worktreePath,
          server: input.experiment.server,
          serverUrl,
          env,
          runId: input.run.id,
          variantId: variant.variantId,
        });
        variant = { ...variant, logs: mergeLogs(variant.logs, server.logs) };
      }

      const command = resolveCommand(
        worktreePath,
        input.evalCommand,
        env,
        input.evalCommand.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      const result = await spawnCommand(command, env);
      await persistLogs(input.run.id, variant.variantId, result.logs);
      variant = { ...variant, exitCode: result.exitCode, logs: mergeLogs(variant.logs, result.logs) };
      if (result.exitCode !== 0) {
        throw new Error(`eval command exited with code ${result.exitCode}`);
      }

      const parsed = validateExperimentResult(
        JSON.parse(await readFile(resultPath, "utf8")) as unknown,
      );
      await saveRepositoryExperimentVariantResult(input.run.id, variant.variantId, parsed);

      return {
        ...variant,
        result: parsed,
        status: "completed",
        completedAt: new Date().toISOString(),
      };
    } catch (err) {
      return {
        ...variant,
        status: "failed",
        completedAt: new Date().toISOString(),
        errorMessage: err instanceof Error ? err.message : String(err),
      };
    } finally {
      stopServer(server?.child ?? null);
    }
  }
}

function resolveEvalCommand(
  experiment: RepositoryExperimentDefinition,
): RepositoryExperimentCommand {
  if (experiment.eval) return experiment.eval;
  throw new Error(
    `Experiment ${experiment.id} is missing eval.command. Add an adapter command that writes RESULT_PATH JSON.`,
  );
}

function replaceVariant(
  run: RepositoryExperimentRun,
  variant: RepositoryExperimentRunVariant,
): RepositoryExperimentRun {
  return {
    ...run,
    variants: run.variants.map((item) =>
      item.variantId === variant.variantId ? variant : item,
    ),
  };
}

async function prepareWorktree(input: {
  repositoryPath: string;
  runId: string;
  variantId: string;
  gitSha: string;
}): Promise<string> {
  const worktreePath = resolve(
    input.repositoryPath,
    ".eval-worktrees",
    input.runId,
    input.variantId,
  );
  await mkdir(dirname(worktreePath), { recursive: true });
  await runGit(
    ["worktree", "add", "--force", "--detach", worktreePath, input.gitSha],
    input.repositoryPath,
  );
  return worktreePath;
}

function variantEnv(input: {
  run: RepositoryExperimentRun;
  experiment: RepositoryExperimentDefinition;
  variant: RepositoryExperimentRunVariant;
  serverUrl: string | null;
  resultPath: string;
}): NodeJS.ProcessEnv {
  const port = input.serverUrl ? new URL(input.serverUrl).port : "";
  return {
    ...process.env,
    EXPERIMENT_ID: input.experiment.id,
    EXPERIMENT_RUN_ID: input.run.id,
    EXPERIMENT_VARIANT_ID: input.variant.variantId,
    EXPERIMENT_GIT_REF: input.variant.gitRef,
    EXPERIMENT_GIT_SHA: input.variant.gitSha,
    EXPERIMENT_DATASET: input.experiment.datasetId ?? input.experiment.datasetName,
    EXPERIMENT_DATASET_NAME: input.experiment.datasetName,
    AGENT_BASE_URL: input.serverUrl ?? process.env["AGENT_BASE_URL"] ?? "",
    RESULT_PATH: input.resultPath,
    PORT: port,
    ...(input.experiment.server?.portEnv
      ? { [input.experiment.server.portEnv]: port }
      : {}),
    ...(input.run.model ? { EVAL_MODEL: input.run.model } : {}),
  };
}

function resolveCommand(
  worktreePath: string,
  command: RepositoryExperimentCommand,
  env: NodeJS.ProcessEnv,
  defaultTimeoutMs: number,
): CommandExecution {
  const cwd = resolve(worktreePath, command.workingDirectory ?? ".");
  assertInsideWorktree(worktreePath, cwd);
  return {
    cwd,
    command: expandCommand(command.command, env),
    timeoutMs: command.timeoutMs ?? defaultTimeoutMs,
  };
}

function assertInsideWorktree(worktreePath: string, candidatePath: string): void {
  const root = resolve(worktreePath);
  const candidate = resolve(candidatePath);
  if (
    candidate !== root &&
    !candidate.startsWith(`${root}\\`) &&
    !candidate.startsWith(`${root}/`)
  ) {
    throw new Error(`Command workingDirectory escapes worktree: ${candidatePath}`);
  }
}

async function startServerAndWait(input: {
  worktreePath: string;
  server: RepositoryExperimentServer;
  serverUrl: string;
  env: NodeJS.ProcessEnv;
  runId: string;
  variantId: string;
}): Promise<StartedServer> {
  const execution = resolveCommand(
    input.worktreePath,
    input.server,
    input.env,
    input.server.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const logs: SpawnResult["logs"] = [
    { stream: "system", message: `Starting server: ${execution.command}` },
  ];
  let closed: { exitCode: number | null; signal: NodeJS.Signals | null } | null = null;
  const child = spawn(shellExecutable(), shellArgs(execution.command), {
    cwd: execution.cwd,
    env: input.env,
    windowsHide: true,
  });

  const addLog = (stream: "stdout" | "stderr") => (chunk: Buffer | string) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line.trim()) continue;
      logs.push({ stream, message: `[server] ${line}` });
      if (logs.length > MAX_LOG_LINES) logs.shift();
    }
  };
  child.stdout.on("data", addLog("stdout"));
  child.stderr.on("data", addLog("stderr"));
  child.on("close", (exitCode, signal) => {
    closed = { exitCode, signal };
    logs.push({
      stream: "system",
      message: `[server] exited code=${exitCode ?? "null"} signal=${signal ?? "null"}`,
    });
  });

  const deadline = Date.now() + (input.server.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
  const healthUrl = healthUrlFor(input.serverUrl, input.server.healthUrl);
  while (Date.now() < deadline) {
    if (closed) {
      await persistLogs(input.runId, input.variantId, logs);
      throw new Error(`server exited before becoming healthy at ${healthUrl}`);
    }
    if (await isHealthy(healthUrl)) {
      logs.push({ stream: "system", message: `Server healthy at ${healthUrl}` });
      await persistLogs(input.runId, input.variantId, logs);
      return { child, baseUrl: input.serverUrl, logs };
    }
    await sleep(1000);
  }

  await persistLogs(input.runId, input.variantId, logs);
  throw new Error(`server did not become healthy at ${healthUrl}`);
}

function healthUrlFor(baseUrl: string, healthUrl: string): string {
  if (/^https?:\/\//i.test(healthUrl)) return healthUrl;
  return `${baseUrl.replace(/\/$/, "")}/${healthUrl.replace(/^\//, "")}`;
}

function stopServer(child: ChildProcess | null): void {
  if (!child || child.killed) return;
  child.kill();
}

async function isHealthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

export function validateExperimentResult(input: unknown): RepositoryExperimentResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("RESULT_PATH JSON must be an object");
  }
  const record = input as Record<string, unknown>;
  if (!record["summary"] || typeof record["summary"] !== "object") {
    throw new Error("RESULT_PATH JSON is missing summary");
  }
  if (!Array.isArray(record["cases"])) {
    throw new Error("RESULT_PATH JSON is missing cases[]");
  }
  for (const [index, item] of record["cases"].entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`RESULT_PATH cases[${index}] must be an object`);
    }
    const id = (item as Record<string, unknown>)["id"];
    if (typeof id !== "string" || !id.trim()) {
      throw new Error(`RESULT_PATH cases[${index}] is missing id`);
    }
    const tokens = (item as Record<string, unknown>)["tokens"];
    if (tokens && typeof tokens === "object" && !Array.isArray(tokens)) {
      const source = (tokens as Record<string, unknown>)["source"];
      if (!["provider", "estimated", "missing"].includes(String(source))) {
        throw new Error(
          `RESULT_PATH cases[${index}].tokens.source is invalid`,
        );
      }
    }
  }
  return input as RepositoryExperimentResult;
}

export function compareExperimentResults(input: {
  experiment: RepositoryExperimentDefinition;
  baseline: RepositoryExperimentResult;
  candidate: RepositoryExperimentResult;
}): {
  comparison: RepositoryExperimentComparison;
  caseComparisons: RepositoryExperimentCaseComparison[];
  guardrails: RepositoryExperimentGuardrailResult[];
} {
  const metricName = input.experiment.metricConfig?.primary ?? input.experiment.primaryMetric.name;
  const direction =
    input.experiment.metricConfig?.optimize ??
    (input.experiment.primaryMetric.direction === "lower_is_better" ? "lower" : "higher");
  const metrics = [
    metricName,
    ...(input.experiment.metricConfig?.secondary ?? []),
    ...input.experiment.metrics,
  ].filter((item, index, all) => item && all.indexOf(item) === index);
  const baselinePrimary = metricValue(input.baseline, metricName);
  const candidatePrimary = metricValue(input.candidate, metricName);
  const usageSourcesCompatible =
    !isTokenMetric(metricName) ||
    tokenUsageSource(input.baseline) === tokenUsageSource(input.candidate);
  const primaryDelta =
    baselinePrimary !== null && candidatePrimary !== null
      ? candidatePrimary - baselinePrimary
      : null;
  const caseComparisons = compareCases(input.baseline, input.candidate);
  const stats = buildExperimentStats({
    baseline: input.baseline,
    candidate: input.candidate,
    metricName,
    direction,
  });
  const guardrails = evaluateGuardrails({
    config: input.experiment.guardrailConfig,
    legacy: input.experiment.guardrails,
    baseline: input.baseline,
    candidate: input.candidate,
  });
  const guardrailsPass =
    usageSourcesCompatible &&
    guardrails.every((guardrail) => guardrail.passed);
  const winner = winnerFor({
    direction,
    baseline: baselinePrimary,
    candidate: candidatePrimary,
    valid: guardrailsPass,
  });

  const comparison: RepositoryExperimentComparison = {
    winner,
    valid:
      guardrailsPass &&
      baselinePrimary !== null &&
      candidatePrimary !== null,
    primaryMetric: {
      name: metricName,
      direction,
      baseline: baselinePrimary,
      candidate: candidatePrimary,
      delta: primaryDelta,
      deltaPct: pctDelta(baselinePrimary, candidatePrimary),
    },
    summary: {
      improved: caseComparisons.filter((item) => item.status === "improved").length,
      regressed: caseComparisons.filter((item) => item.status === "regressed").length,
      unchanged: caseComparisons.filter((item) => item.status === "unchanged").length,
      missing: caseComparisons.filter((item) => item.status === "missing").length,
    },
    metrics: metrics.map((metric) => {
      const baseline = metricValue(input.baseline, metric);
      const candidate = metricValue(input.candidate, metric);
      return {
        metric,
        baseline,
        candidate,
        delta:
          baseline !== null && candidate !== null ? candidate - baseline : null,
        deltaPct: pctDelta(baseline, candidate),
      };
    }),
    guardrails,
    stats,
    conclusion: conclusionFor({
      metricName,
      direction,
      baseline: baselinePrimary,
      candidate: candidatePrimary,
      guardrailsPass,
      failedGuardrails: guardrails.filter((guardrail) => !guardrail.passed),
    }) +
      (usageSourcesCompatible
        ? ""
        : " Token usage sources differ between variants.") +
      ` ${experimentSignificanceText(stats.primaryMetric, metricName)}` +
      ` ${experimentQualityText(stats.quality)}`,
  };

  return { comparison, caseComparisons, guardrails };
}

function buildExperimentStats(input: {
  baseline: RepositoryExperimentResult;
  candidate: RepositoryExperimentResult;
  metricName: string;
  direction: "higher" | "lower";
}): NonNullable<RepositoryExperimentComparison["stats"]> {
  const primary = pairedStatsForMetric(
    input.baseline,
    input.candidate,
    input.metricName,
  );
  const primaryDirection =
    !primary.significant || primary.meanDelta === null
      ? "inconclusive"
      : input.direction === "lower"
        ? primary.meanDelta < 0
          ? "improved"
          : "regressed"
        : primary.meanDelta > 0
          ? "improved"
          : "regressed";

  return {
    primaryMetric: {
      ...primary,
      direction: primaryDirection,
      metric: input.metricName,
      optimize: input.direction,
    },
    quality: pairedStatsForMetric(
      input.baseline,
      input.candidate,
      "avg_score",
    ),
  };
}

function pairedStatsForMetric(
  baseline: RepositoryExperimentResult,
  candidate: RepositoryExperimentResult,
  metric: string,
): PairedComparisonStats {
  const baselineScores = new Map<string, number>();
  const candidateScores = new Map<string, number>();
  for (const item of baseline.cases) {
    const value = caseMetricValue(item, metric);
    if (value !== null) baselineScores.set(item.id, value);
  }
  for (const item of candidate.cases) {
    const value = caseMetricValue(item, metric);
    if (value !== null) candidateScores.set(item.id, value);
  }
  return pairedComparisonStats(
    buildPairedScoreDiffs(baselineScores, candidateScores),
    { seed: 1 },
  );
}

function caseMetricValue(
  item: RepositoryExperimentResult["cases"][number],
  metric: string,
): number | null {
  switch (metric) {
    case "score":
    case "avg_score":
    case "avgScore":
      return optionalNumber(item.score);
    case "success_rate":
    case "successRate":
      return typeof item.passed === "boolean" ? (item.passed ? 1 : 0) : null;
    case "latency_ms":
    case "avg_latency_ms":
    case "latencyMs":
      return optionalNumber(item.latencyMs);
    case "prompt_tokens":
    case "promptTokens":
      return optionalNumber(item.tokens?.prompt);
    case "completion_tokens":
    case "completionTokens":
      return optionalNumber(item.tokens?.completion);
    case "total_tokens":
    case "totalTokens":
      return optionalNumber(item.tokens?.total);
    case "cost_usd":
    case "costUsd":
    case "cost":
      return optionalNumber(item.costUsd);
    default:
      return optionalNumber(item.metadata?.[metric]);
  }
}

function experimentSignificanceText(
  stats: NonNullable<RepositoryExperimentComparison["stats"]>["primaryMetric"],
  metricName: string,
): string {
  if (stats.bootstrapCI === null) {
    return `No paired ${metricName} values are available for significance testing.`;
  }
  const ci = stats.bootstrapCI;
  const interval = `95% CI [${ci.lo.toFixed(3)}, ${ci.hi.toFixed(3)}]`;
  if (!stats.significant) {
    return `${metricName} change is inconclusive (${interval} includes 0).`;
  }
  return stats.direction === "improved"
    ? `${metricName} improved significantly (${interval}).`
    : `${metricName} regressed significantly (${interval}).`;
}

function experimentQualityText(stats: PairedComparisonStats): string {
  if (stats.bootstrapCI === null) {
    return "No paired quality scores are available.";
  }
  const ci = stats.bootstrapCI;
  const interval = `95% CI [${ci.lo.toFixed(3)}, ${ci.hi.toFixed(3)}]`;
  if (!stats.significant) {
    return `Quality is statistically unchanged (${interval} includes 0).`;
  }
  return stats.direction === "improved"
    ? `Quality improved significantly (${interval}).`
    : `Quality regressed significantly (${interval}).`;
}

function isTokenMetric(metric: string): boolean {
  return /token/i.test(metric);
}

function tokenUsageSource(
  result: RepositoryExperimentResult,
): string | null {
  const sources = new Set(
    result.cases
      .map((item) => item.tokens?.source)
      .filter(
        (
          source,
        ): source is "provider" | "estimated" | "missing" =>
          Boolean(source),
      ),
  );
  return sources.size === 1 ? [...sources][0]! : null;
}

function metricValue(result: RepositoryExperimentResult, metric: string): number | null {
  const summary = result.summary as Record<string, unknown>;
  const direct = optionalNumber(summary[metric]);
  if (direct !== null) return direct;
  const normalized = metric.replace(/_([a-z])/g, (_match, char: string) => char.toUpperCase());
  const camel = optionalNumber(summary[normalized]);
  if (camel !== null) return camel;
  const aliases: Record<string, string> = {
    avg_score: "avgScore",
    success_rate: "successRate",
    latency_ms: "latencyMsAvg",
    avg_latency_ms: "latencyMsAvg",
    prompt_tokens: "promptTokens",
    completion_tokens: "completionTokens",
    total_tokens: "totalTokens",
    cost_usd: "costUsd",
    cost: "costUsd",
  };
  return aliases[metric] ? optionalNumber(summary[aliases[metric]]) : null;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function compareCases(
  baseline: RepositoryExperimentResult,
  candidate: RepositoryExperimentResult,
): RepositoryExperimentCaseComparison[] {
  const byBaseline = new Map(baseline.cases.map((item) => [item.id, item]));
  const byCandidate = new Map(candidate.cases.map((item) => [item.id, item]));
  const ids = [...new Set([...byBaseline.keys(), ...byCandidate.keys()])].sort();
  return ids.map((caseId) => {
    const before = byBaseline.get(caseId);
    const after = byCandidate.get(caseId);
    if (!before || !after) {
      return {
        caseId,
        status: "missing",
        scoreDelta: null,
        latencyDeltaMs: null,
        totalTokensDelta: null,
        costDeltaUsd: null,
        ...(before ? { baseline: before } : {}),
        ...(after ? { candidate: after } : {}),
        metadata: before?.metadata ?? after?.metadata,
      };
    }
    const scoreDelta = delta(before.score, after.score);
    return {
      caseId,
      status:
        scoreDelta === null || Math.abs(scoreDelta) <= 0.05
          ? "unchanged"
          : scoreDelta > 0
            ? "improved"
            : "regressed",
      scoreDelta,
      latencyDeltaMs: delta(before.latencyMs, after.latencyMs),
      totalTokensDelta: delta(before.tokens?.total, after.tokens?.total),
      costDeltaUsd: delta(before.costUsd, after.costUsd),
      baseline: before,
      candidate: after,
      metadata: before.metadata ?? after.metadata,
    };
  });
}

function delta(before: unknown, after: unknown): number | null {
  const left = optionalNumber(before);
  const right = optionalNumber(after);
  return left !== null && right !== null ? right - left : null;
}

function evaluateGuardrails(input: {
  config?: RepositoryExperimentGuardrailConfig;
  legacy: RepositoryExperimentDefinition["guardrails"];
  baseline: RepositoryExperimentResult;
  candidate: RepositoryExperimentResult;
}): RepositoryExperimentGuardrailResult[] {
  const config = input.config ?? legacyGuardrailConfig(input.legacy);
  return Object.entries(config).map(([metric, guardrail]) => {
    const baseline = metricValue(input.baseline, metric);
    const candidate = metricValue(input.candidate, metric);
    const metricDelta =
      baseline !== null && candidate !== null ? candidate - baseline : null;
    if (baseline === null || candidate === null || metricDelta === null) {
      return {
        metric,
        baselineValue: baseline,
        candidateValue: candidate,
        delta: metricDelta,
        threshold: null,
        passed: false,
        reason: "missing metric value",
      };
    }
    const checks: Array<{ passed: boolean; threshold: number; reason: string }> = [];
    if (typeof guardrail.maxDrop === "number") {
      checks.push({
        passed: metricDelta >= -guardrail.maxDrop,
        threshold: -guardrail.maxDrop,
        reason: `maxDrop ${guardrail.maxDrop}`,
      });
    }
    if (typeof guardrail.maxIncrease === "number") {
      checks.push({
        passed: metricDelta <= guardrail.maxIncrease,
        threshold: guardrail.maxIncrease,
        reason: `maxIncrease ${guardrail.maxIncrease}`,
      });
    }
    if (typeof guardrail.maxIncreasePct === "number") {
      const pct = pctDelta(baseline, candidate);
      checks.push({
        passed: pct !== null && pct <= guardrail.maxIncreasePct,
        threshold: guardrail.maxIncreasePct,
        reason: `maxIncreasePct ${guardrail.maxIncreasePct}`,
      });
    }
    const failed = checks.find((check) => !check.passed);
    return {
      metric,
      baselineValue: baseline,
      candidateValue: candidate,
      delta: metricDelta,
      threshold: failed?.threshold ?? checks[0]?.threshold ?? null,
      passed: !failed,
      ...(failed ? { reason: failed.reason } : {}),
    };
  });
}

function legacyGuardrailConfig(
  guardrails: RepositoryExperimentDefinition["guardrails"],
): RepositoryExperimentGuardrailConfig {
  return Object.fromEntries(
    guardrails.map((guardrail) => [
      guardrail.metric,
      guardrail.direction === "lower_is_better"
        ? { maxIncrease: guardrail.maxRegression }
        : { maxDrop: guardrail.maxRegression },
    ]),
  );
}

function winnerFor(input: {
  direction: "higher" | "lower";
  baseline: number | null;
  candidate: number | null;
  valid: boolean;
}): RepositoryExperimentComparison["winner"] {
  if (!input.valid || input.baseline === null || input.candidate === null) {
    return "inconclusive";
  }
  if (input.baseline === input.candidate) return "tie";
  return input.direction === "lower"
    ? input.candidate < input.baseline ? "candidate" : "baseline"
    : input.candidate > input.baseline ? "candidate" : "baseline";
}

function conclusionFor(input: {
  metricName: string;
  direction: "higher" | "lower";
  baseline: number | null;
  candidate: number | null;
  guardrailsPass: boolean;
  failedGuardrails: RepositoryExperimentGuardrailResult[];
}): string {
  if (input.baseline === null || input.candidate === null) {
    return `Comparison is inconclusive because ${input.metricName} is missing.`;
  }
  if (!input.guardrailsPass) {
    return `Candidate failed guardrails: ${input.failedGuardrails.map((item) => item.metric).join(", ")}.`;
  }
  const pct = pctDelta(input.baseline, input.candidate);
  const improved =
    input.direction === "lower"
      ? input.candidate < input.baseline
      : input.candidate > input.baseline;
  const movement =
    pct === null
      ? `${input.candidate - input.baseline}`
      : `${Math.abs(pct).toFixed(2)}%`;
  return improved
    ? `Candidate improved ${input.metricName} by ${movement} and passed guardrails.`
    : `Candidate did not improve ${input.metricName}, but passed guardrails.`;
}

function pctDelta(before: number | null, after: number | null): number | null {
  if (before === null || after === null || Math.abs(before) < 0.001) return null;
  return Number((((after - before) / before) * 100).toFixed(2));
}

function mergeLogs(
  current: string[],
  next: SpawnResult["logs"],
): string[] {
  return [...current, ...next.map((entry) => `[${entry.stream}] ${entry.message}`)].slice(
    -MAX_LOG_LINES,
  );
}

async function persistLogs(
  runId: string,
  variantId: string,
  logs: SpawnResult["logs"],
): Promise<void> {
  for (const log of logs) {
    await appendRepositoryExperimentLog(runId, variantId, log);
  }
}

async function cleanupWorktrees(
  repositoryPath: string,
  run: RepositoryExperimentRun,
): Promise<void> {
  for (const variant of run.variants) {
    if (!variant.worktreePath) continue;
    await runGit(["worktree", "remove", "--force", variant.worktreePath], repositoryPath)
      .catch(async () => {
        await rm(variant.worktreePath!, { recursive: true, force: true });
      });
  }
  await runGit(["worktree", "prune"], repositoryPath).catch(() => undefined);
}

function serverUrlFor(runId: string, variantId: string, gitSha: string): string {
  const seed = Number.parseInt(gitSha.slice(0, 8), 16);
  const runSeed = `${runId}:${variantId}`
    .replace(/-/g, "")
    .slice(0, 16)
    .split("")
    .reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const offset = ((Number.isNaN(seed) ? 0 : seed) + runSeed) % 10000;
  return `http://localhost:${45000 + offset}`;
}

async function runGit(args: string[], cwd: string): Promise<void> {
  const result = await spawnRaw("git", args, cwd, 120000);
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.logs.map((log) => log.message).join("\n")}`);
  }
}

async function spawnRaw(
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<SpawnResult> {
  return await new Promise((resolvePromise, reject) => {
    const logs: SpawnResult["logs"] = [];
    const child = spawn(executable, args, {
      cwd,
      env: process.env,
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      logs.push({ stream: "system", message: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    const addLog = (stream: "stdout" | "stderr") => (chunk: Buffer | string) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (line.trim()) logs.push({ stream, message: line });
      }
    };
    child.stdout.on("data", addLog("stdout"));
    child.stderr.on("data", addLog("stderr"));
    child.on("error", reject);
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolvePromise({ exitCode, logs });
    });
  });
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}
