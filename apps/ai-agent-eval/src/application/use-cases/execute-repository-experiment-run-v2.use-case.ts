import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  Dataset,
  DatasetExample,
  DatasetId,
} from "../../domain/evaluation";
import type {
  RegisteredExperimentRepository,
  RepositoryExperimentResult,
  RepositoryExperimentRun,
  RepositoryExperimentRunManifest,
  RepositoryExperimentRunVariant,
} from "../../domain/repository-experiments";
import { getRepositoryExperiment } from "../../infrastructure/repositories/experiment-discovery";
import {
  appendRepositoryExperimentLog,
  getRepositoryExperimentRawDir,
  getRepositoryExperimentRepetitionResultPath,
  getRepositoryExperimentResultPath,
  saveRepositoryExperimentCaseComparisons,
  saveRepositoryExperimentComparison,
  saveRepositoryExperimentDatasetSnapshot,
  saveRepositoryExperimentGuardrails,
  saveRepositoryExperimentManifest,
  saveRepositoryExperimentRepetitionResult,
  saveRepositoryExperimentRun,
  saveRepositoryExperimentVariant,
  saveRepositoryExperimentVariantResult,
} from "../../infrastructure/persistence/repository-experiment-run.store";
import {
  executeRuntimeCommand,
  ProcessRuntimeExecutor,
  resolveRuntimeCommand,
  type RuntimeLog,
} from "../../infrastructure/runtime/process-variant-runtime.executor";
import {
  compareExperimentResults,
  validateExperimentResult,
} from "./execute-repository-experiment-run.use-case";

type ExecuteInput = {
  repository: RegisteredExperimentRepository;
  run: RepositoryExperimentRun;
  listDatasets: (projectId?: string) => Promise<Dataset[]>;
  getDataset: (
    id: DatasetId,
  ) => Promise<{ dataset: Dataset; examples: DatasetExample[] }>;
};

type DatasetSnapshot = {
  schemaVersion: 1;
  dataset: {
    id: string;
    projectId: string;
    name: string;
    description: string;
    sourceType: string;
    sourceMetadata: Record<string, unknown>;
    versionId: string | null;
  };
  rows: Array<{
    id: string;
    input: string;
    output: unknown;
    groundTruth: string;
    metadata: Record<string, unknown>;
  }>;
};

export class ExecuteRepositoryExperimentRunV2UseCase {
  private readonly runtimeExecutor = new ProcessRuntimeExecutor();

  async execute(input: ExecuteInput): Promise<void> {
    let run = input.run;
    try {
      const detail = await getRepositoryExperiment(
        input.repository,
        run.experimentId,
      );
      if (!detail) throw new Error(`Experiment not found: ${run.experimentId}`);
      if (!detail.experiment.runtime || !detail.experiment.adapter) {
        throw new Error(
          `Experiment ${detail.experiment.id} requires runtime and adapter configuration`,
        );
      }

      const snapshot = await createDatasetSnapshot(input, run.datasetName);
      const snapshotPath = await saveRepositoryExperimentDatasetSnapshot(
        run.id,
        snapshot.value,
      );
      run = {
        ...run,
        status: "running",
        startedAt: new Date().toISOString(),
        datasetSnapshotPath: snapshotPath,
        errorMessage: null,
      };
      await saveRepositoryExperimentRun(run);

      const completed: RepositoryExperimentRunVariant[] = [];
      const manifestVariants: RepositoryExperimentRunManifest["variants"] = [];
      for (const queuedVariant of run.variants) {
        const execution = await this.executeVariant({
          repository: input.repository,
          run,
          variant: queuedVariant,
          snapshotPath,
        });
        completed.push(execution.variant);
        manifestVariants.push(execution.manifest);
        run = replaceVariant(run, execution.variant);
        await saveRepositoryExperimentRun(run);
        if (execution.variant.status === "failed") {
          throw new Error(
            `${execution.variant.label} variant failed: ${execution.variant.errorMessage}`,
          );
        }
      }

      const manifest = await createManifest({
        repository: input.repository,
        run,
        snapshot,
        snapshotPath,
        variants: manifestVariants,
      });
      await saveRepositoryExperimentManifest(run.id, manifest);

      const [baseline, candidate] = completed;
      if (!baseline?.result || !candidate?.result) {
        throw new Error("Experiment requires completed variant results");
      }
      const { comparison, caseComparisons, guardrails } =
        compareExperimentResults({
          experiment: detail.experiment,
          baseline: baseline.result,
          candidate: candidate.result,
        });
      await saveRepositoryExperimentComparison(run.id, comparison);
      await saveRepositoryExperimentCaseComparisons(run.id, caseComparisons);
      await saveRepositoryExperimentGuardrails(run.id, guardrails);

      run = {
        ...run,
        variants: completed,
        manifest,
        comparison,
        caseComparisons,
        guardrailResults: guardrails,
        status: "completed",
        completedAt: new Date().toISOString(),
      };
      await saveRepositoryExperimentRun(run);
    } catch (error) {
      run = {
        ...run,
        status: "failed",
        completedAt: new Date().toISOString(),
        errorMessage: error instanceof Error ? error.message : String(error),
      };
      await saveRepositoryExperimentRun(run);
    } finally {
      if (!run.keepWorktrees) {
        await cleanupWorktrees(input.repository.path, run).catch(
          () => undefined,
        );
      }
    }
  }

  private async executeVariant(input: {
    repository: RegisteredExperimentRepository;
    run: RepositoryExperimentRun;
    variant: RepositoryExperimentRunVariant;
    snapshotPath: string;
  }): Promise<{
    variant: RepositoryExperimentRunVariant;
    manifest: RepositoryExperimentRunManifest["variants"][number];
  }> {
    let variant: RepositoryExperimentRunVariant = {
      ...input.variant,
      status: "running",
      startedAt: new Date().toISOString(),
      errorMessage: null,
      logs: [],
      repetitionResults: [],
    };
    let running:
      | Awaited<ReturnType<ProcessRuntimeExecutor["start"]>>
      | null = null;
    let manifest = {
      id: variant.variantId,
      gitRef: variant.gitRef,
      gitSha: variant.gitSha,
      lockfileHash: null,
      packageManager: null,
    };

    try {
      const worktreePath = await prepareWorktree({
        repositoryPath: input.repository.path,
        runId: input.run.id,
        variantId: variant.variantId,
        gitSha: variant.gitSha,
      });
      const runtime = input.run.runtime!;
      const adapter = input.run.adapter!;
      const serverUrl = serverUrlFor(
        input.run.id,
        variant.variantId,
        variant.gitSha,
      );
      const storagePath = join(
        dirname(input.snapshotPath),
        "variants",
        variant.variantId,
        "runtime",
        "storage",
      );
      await mkdir(storagePath, { recursive: true });
      manifest = {
        id: variant.variantId,
        gitRef: variant.gitRef,
        gitSha: variant.gitSha,
        ...(await readVariantBuildIdentity(worktreePath)),
      };
      const env = buildVariantEnv({
        run: input.run,
        variant,
        worktreePath,
        serverUrl,
        snapshotPath: input.snapshotPath,
        storagePath,
        lockfileHash: manifest.lockfileHash,
      });
      const persist = async (logs: RuntimeLog[]) => {
        await persistLogs(input.run.id, variant.variantId, logs);
        variant = { ...variant, logs: mergeLogs(variant.logs, logs) };
      };

      variant = {
        ...variant,
        worktreePath,
        serverUrl,
        command: adapter.command,
        resultPath: getRepositoryExperimentResultPath(
          input.run.id,
          variant.variantId,
        ),
      };
      await saveRepositoryExperimentVariant(input.run.id, variant);

      await this.runtimeExecutor.prepare({
        worktreePath,
        serverUrl,
        env,
        runtime,
        onLogs: persist,
      });
      running = await this.runtimeExecutor.start({
        worktreePath,
        serverUrl,
        env,
        runtime,
        onLogs: persist,
      });

      const probe = await executeAdapter({
        repositoryPath: input.repository.path,
        command: adapter,
        env: { ...env, EXPERIMENT_PROBE_ONLY: "1" },
      });
      await persist(probe.logs);
      if (probe.exitCode !== 0) {
        throw new Error(
          `adapter_incompatible: ${adapter.id} probe exited with code ${probe.exitCode}`,
        );
      }

      const repetitionResults: RepositoryExperimentResult[] = [];
      for (
        let repetition = 1;
        repetition <= input.run.execution.repetitions;
        repetition += 1
      ) {
        const resultPath = getRepositoryExperimentRepetitionResultPath(
          input.run.id,
          variant.variantId,
          repetition,
        );
        const rawDir = getRepositoryExperimentRawDir(
          input.run.id,
          variant.variantId,
          repetition,
        );
        await mkdir(rawDir, { recursive: true });
        const execution = await executeAdapter({
          repositoryPath: input.repository.path,
          command: adapter,
          env: {
            ...env,
            EXPERIMENT_REPETITION: String(repetition),
            RESULT_PATH: resultPath,
            RAW_RESULT_DIR: rawDir,
          },
        });
        await persist(execution.logs);
        if (execution.exitCode !== 0) {
          throw new Error(
            `adapter_execution_failed: repetition ${repetition} exited with code ${execution.exitCode}`,
          );
        }
        const result = validateExperimentResult(
          JSON.parse(await readFile(resultPath, "utf8")) as unknown,
        );
        repetitionResults.push(result);
        await saveRepositoryExperimentRepetitionResult(
          input.run.id,
          variant.variantId,
          repetition,
          result,
        );
      }

      const aggregated = aggregateRepetitions(repetitionResults);
      await saveRepositoryExperimentVariantResult(
        input.run.id,
        variant.variantId,
        aggregated,
      );
      return {
        manifest,
        variant: {
          ...variant,
          repetitionResults,
          result: aggregated,
          status: "completed",
          exitCode: 0,
          completedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      return {
        manifest,
        variant: {
          ...variant,
          status: "failed",
          completedAt: new Date().toISOString(),
          errorMessage: error instanceof Error ? error.message : String(error),
        },
      };
    } finally {
      if (running) await this.runtimeExecutor.stop(running);
    }
  }
}

async function createDatasetSnapshot(
  input: ExecuteInput,
  datasetName: string,
): Promise<{
  value: DatasetSnapshot;
  contentHash: string;
  versionId: string | null;
}> {
  const datasets = await input.listDatasets();
  const dataset = datasets.find((candidate) => candidate.name === datasetName);
  if (!dataset) throw new Error(`Dataset not found: ${datasetName}`);
  const loaded = await input.getDataset(dataset.id);
  const embeddedVersions = loaded.examples
    .map((example) => Number(example.metadata?.["__datasetVersion"]))
    .filter((version) => Number.isFinite(version));
  const latestEmbeddedVersion =
    embeddedVersions.length > 0 ? Math.max(...embeddedVersions) : null;
  const selected = loaded.examples.filter((example) => {
    if (dataset.currentVersionId) {
      return example.versionId === dataset.currentVersionId;
    }
    if (latestEmbeddedVersion !== null) {
      return (
        Number(example.metadata?.["__datasetVersion"]) ===
        latestEmbeddedVersion
      );
    }
    return true;
  });
  const snapshotVersionId =
    dataset.currentVersionId ??
    (latestEmbeddedVersion === null
      ? null
      : (selected[0]?.metadata?.["__datasetVersionId"] as
          | string
          | undefined) ?? `legacy:v${latestEmbeddedVersion}`);
  const value: DatasetSnapshot = {
    schemaVersion: 1,
    dataset: {
      id: dataset.id,
      projectId: dataset.projectId,
      name: dataset.name,
      description: dataset.description,
      sourceType: dataset.sourceType,
      sourceMetadata: dataset.sourceMetadata,
      versionId: snapshotVersionId,
    },
    rows: selected.map((example) => ({
      id: example.id,
      input: example.input,
      output: example.output,
      groundTruth: example.goldenOutput,
      metadata: example.metadata,
    })),
  };
  return {
    value,
    contentHash: sha256(stableJson(value)),
    versionId: snapshotVersionId,
  };
}

async function createManifest(input: {
  repository: RegisteredExperimentRepository;
  run: RepositoryExperimentRun;
  snapshot: Awaited<ReturnType<typeof createDatasetSnapshot>>;
  snapshotPath: string;
  variants: RepositoryExperimentRunManifest["variants"];
}): Promise<RepositoryExperimentRunManifest> {
  return {
    schemaVersion: 1,
    trustedLocalExecution: true,
    repositoryId: input.run.repositoryId,
    experimentId: input.run.experimentId,
    harnessSha: await gitOutput(["rev-parse", "HEAD"], input.repository.path)
      .then((value) => value.trim())
      .catch(() => null),
    dataset: {
      id: input.snapshot.value.dataset.id,
      name: input.snapshot.value.dataset.name,
      versionId: input.snapshot.versionId,
      contentHash: input.snapshot.contentHash,
      snapshotPath: input.snapshotPath,
      rowCount: input.snapshot.value.rows.length,
    },
    adapter: {
      id: input.run.adapter?.id ?? "unknown",
      parserVersion: input.run.adapter?.parserVersion ?? null,
    },
    model: input.run.model,
    execution: input.run.execution,
    runtime: {
      isolation: "process",
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      bun: process.versions.bun ?? null,
    },
    variants: input.variants,
    environment: {
      EVAL_BASE_URL: process.env["EVAL_BASE_URL"] ?? "http://localhost:4097",
      EVAL_MODEL: input.run.model ?? "",
    },
    createdAt: new Date().toISOString(),
  };
}

function buildVariantEnv(input: {
  run: RepositoryExperimentRun;
  variant: RepositoryExperimentRunVariant;
  worktreePath: string;
  serverUrl: string;
  snapshotPath: string;
  storagePath: string;
  lockfileHash: string | null;
}): NodeJS.ProcessEnv {
  const port = new URL(input.serverUrl).port;
  const packageCache = resolve(
    input.run.datasetSnapshotPath
      ? dirname(dirname(input.run.datasetSnapshotPath))
      : input.worktreePath,
    ".package-cache",
    input.lockfileHash ?? "unknown",
  );
  return {
    ...process.env,
    EXPERIMENT_ID: input.run.experimentId,
    EXPERIMENT_RUN_ID: input.run.id,
    EXPERIMENT_VARIANT_ID: input.variant.variantId,
    EXPERIMENT_GIT_REF: input.variant.gitRef,
    EXPERIMENT_GIT_SHA: input.variant.gitSha,
    EXPERIMENT_WORKTREE_PATH: input.worktreePath,
    EXPERIMENT_DATASET: input.run.datasetName,
    EXPERIMENT_DATASET_NAME: input.run.datasetName,
    EXPERIMENT_DATASET_SNAPSHOT: input.snapshotPath,
    EXPERIMENT_CASE_CONCURRENCY: String(input.run.execution.caseConcurrency),
    AGENT_BASE_URL: input.serverUrl,
    PORT: port,
    QWERY_STORAGE_DIR: input.storagePath,
    PNPM_STORE_DIR: packageCache,
    ...(input.run.runtime?.server.portEnv
      ? { [input.run.runtime.server.portEnv]: port }
      : {}),
    ...(input.run.model ? { EVAL_MODEL: input.run.model } : {}),
  };
}

async function executeAdapter(input: {
  repositoryPath: string;
  command: NonNullable<RepositoryExperimentRun["adapter"]>;
  env: NodeJS.ProcessEnv;
}) {
  return executeRuntimeCommand(
    resolveRuntimeCommand(input.repositoryPath, input.command),
    input.env,
  );
}

export function aggregateRepetitions(
  results: RepositoryExperimentResult[],
): RepositoryExperimentResult {
  if (results.length === 0) {
    throw new Error("Cannot aggregate zero repetitions");
  }
  if (results.length === 1) return results[0]!;
  const ids = [
    ...new Set(results.flatMap((result) => result.cases.map((item) => item.id))),
  ].sort();
  const cases = ids.map((id) => {
    const values = results
      .map((result) => result.cases.find((item) => item.id === id))
      .filter(
        (
          item,
        ): item is RepositoryExperimentResult["cases"][number] =>
          Boolean(item),
      );
    const first = values[0]!;
    const tokenSources = new Set(values.map((item) => item.tokens?.source));
    const source =
      tokenSources.size === 1
        ? (first.tokens?.source ?? "missing")
        : "missing";
    return {
      ...first,
      score: mean(values.map((item) => item.score)),
      passed: values.filter((item) => item.passed).length >= values.length / 2,
      latencyMs: median(values.map((item) => item.latencyMs)),
      tokens: {
        prompt: median(values.map((item) => item.tokens?.prompt)),
        completion: median(values.map((item) => item.tokens?.completion)),
        total: median(values.map((item) => item.tokens?.total)),
        source,
      },
    };
  });
  const passed = cases.filter((item) => item.passed).length;
  return {
    summary: {
      total: cases.length,
      passed,
      failed: cases.length - passed,
      successRate: cases.length ? passed / cases.length : 0,
      avgScore: mean(cases.map((item) => item.score)),
      latencyMsAvg: mean(cases.map((item) => item.latencyMs)),
      promptTokens: sumNullable(cases.map((item) => item.tokens.prompt)),
      completionTokens: sumNullable(
        cases.map((item) => item.tokens.completion),
      ),
      totalTokens: sumNullable(cases.map((item) => item.tokens.total)),
      repetitions: results.length,
      variance: {
        totalTokens: variance(
          results.map((result) =>
            optionalNumber(result.summary.totalTokens),
          ),
        ),
      },
    },
    cases,
  };
}

function mean(values: Array<number | undefined>): number {
  const present = values.filter(
    (value): value is number => typeof value === "number",
  );
  return present.length
    ? present.reduce((sum, value) => sum + value, 0) / present.length
    : 0;
}

function median(values: Array<number | null | undefined>): number | null {
  const present = values
    .filter((value): value is number => typeof value === "number")
    .sort((left, right) => left - right);
  if (!present.length) return null;
  const middle = Math.floor(present.length / 2);
  return present.length % 2
    ? present[middle]!
    : (present[middle - 1]! + present[middle]!) / 2;
}

function sumNullable(values: Array<number | null>): number | null {
  return values.every((value) => typeof value === "number")
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
}

function variance(values: Array<number | null>): number | null {
  const present = values.filter(
    (value): value is number => typeof value === "number",
  );
  if (present.length < 2) return 0;
  const average = mean(present);
  return (
    present.reduce((sum, value) => sum + (value - average) ** 2, 0) /
    present.length
  );
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

async function readVariantBuildIdentity(worktreePath: string): Promise<{
  lockfileHash: string | null;
  packageManager: string | null;
}> {
  const lockfile = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"]
    .map((name) => resolve(worktreePath, name))
    .find(existsSync);
  const packageJsonPath = resolve(worktreePath, "package.json");
  const packageManager = existsSync(packageJsonPath)
    ? (
        JSON.parse(await readFile(packageJsonPath, "utf8")) as {
          packageManager?: string;
        }
      ).packageManager ?? null
    : null;
  return {
    lockfileHash: lockfile
      ? sha256(await readFile(lockfile))
      : null,
    packageManager,
  };
}

async function prepareWorktree(input: {
  repositoryPath: string;
  runId: string;
  variantId: string;
  gitSha: string;
}): Promise<string> {
  const path = resolve(
    input.repositoryPath,
    ".eval-worktrees",
    input.runId,
    input.variantId,
  );
  await mkdir(dirname(path), { recursive: true });
  await git(["worktree", "add", "--force", "--detach", path, input.gitSha], input.repositoryPath);
  return path;
}

async function cleanupWorktrees(
  repositoryPath: string,
  run: RepositoryExperimentRun,
): Promise<void> {
  for (const variant of run.variants) {
    if (!variant.worktreePath) continue;
    await git(
      ["worktree", "remove", "--force", variant.worktreePath],
      repositoryPath,
    ).catch(() => rm(variant.worktreePath!, { recursive: true, force: true }));
  }
  await git(["worktree", "prune"], repositoryPath).catch(() => undefined);
}

async function git(args: string[], cwd: string): Promise<void> {
  await gitOutput(args, cwd);
}

async function gitOutput(args: string[], cwd: string): Promise<string> {
  return await new Promise((resolvePromise, reject) => {
    const child = spawn("git", args, {
      cwd,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolvePromise(stdout)
        : reject(new Error(`git ${args.join(" ")} failed: ${stderr}`)),
    );
  });
}

function serverUrlFor(runId: string, variantId: string, gitSha: string): string {
  const seed = Number.parseInt(gitSha.slice(0, 8), 16);
  const runSeed = `${runId}:${variantId}`
    .split("")
    .reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return `http://localhost:${45000 + ((seed + runSeed) % 10000)}`;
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

async function persistLogs(
  runId: string,
  variantId: string,
  logs: RuntimeLog[],
): Promise<void> {
  for (const log of logs) {
    await appendRepositoryExperimentLog(runId, variantId, log);
  }
}

function mergeLogs(current: string[], logs: RuntimeLog[]): string[] {
  return [
    ...current,
    ...logs.map((log) => `[${log.stream}] ${log.message}`),
  ].slice(-400);
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}
