import { existsSync } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type {
  RegisteredExperimentRepository,
  RepositoryExperimentCommand,
  RepositoryExperimentDefinition,
  RepositoryExperimentDetail,
  RepositoryExperimentGuardrailConfig,
  RepositoryExperimentMetricConfig,
  RepositoryExperimentSummary,
  RepositoryExperimentServer,
  RepositorySuiteDefinition,
} from "../../domain/repository-experiments";
import type { ExperimentMetricDirection } from "../../domain/repository-experiments";

const execFileAsync = promisify(execFile);
const LOWER_IS_BETTER = new Set([
  "total_tokens",
  "totalTokens",
  "prompt_tokens",
  "promptTokens",
  "completion_tokens",
  "completionTokens",
  "latency_ms",
  "latencyMs",
  "avg_latency_ms",
  "latencyMsAvg",
  "cost_usd",
  "costUsd",
  "cost",
]);
const DEFAULT_GUARDRAILS: Record<string, number> = {
  avg_score: 0.01,
  success_rate: 0.02,
};

function resolveCandidatePath(...parts: string[]): string | null {
  const candidate = resolve(...parts);
  return existsSync(candidate) ? candidate : null;
}

function findDefaultQweryCorePath(): string | null {
  const cwd = process.cwd();
  const candidates = [
    resolveCandidatePath(cwd, "..", "another-qwery", "qwery-core"),
    resolveCandidatePath(cwd, "..", "..", "another-qwery", "qwery-core"),
    resolveCandidatePath(cwd, "..", "..", "..", "another-qwery", "qwery-core"),
    resolveCandidatePath(cwd, "qwery-core"),
    resolveCandidatePath(cwd, "..", "qwery-core"),
    resolveCandidatePath(cwd, "..", "..", "qwery-core"),
    resolveCandidatePath(cwd, "..", "..", "..", "qwery-core"),
    resolveCandidatePath(cwd, "..", "..", "..", "..", "qwery-core"),
    resolveCandidatePath("C:\\Users\\Ahmed\\test\\another-qwery\\qwery-core"),
    resolveCandidatePath("C:\\Users\\Ahmed\\test\\qwery-core"),
  ];
  return candidates.find((candidate): candidate is string => Boolean(candidate));
}

function repoPathFromEnv(): string | null {
  const explicit = process.env["QWERY_CORE_REPO_PATH"]?.trim();
  if (explicit) return resolve(explicit);
  return findDefaultQweryCorePath();
}

export function listRegisteredExperimentRepositories(): RegisteredExperimentRepository[] {
  const qweryCorePath = repoPathFromEnv();
  if (!qweryCorePath) return [];

  return [
    {
      id: "qwery-core",
      name: "Qwery Core",
      path: qweryCorePath,
      experimentsPath: resolveExperimentPath(qweryCorePath),
      suiteRegistryPath:
        "packages/agent-factory-sdk/evals-regression/suites.registry.ts",
      runner: "qwery-core",
    },
  ];
}

function resolveExperimentPath(repositoryPath: string): string {
  const candidates = [
    "evals/experiments",
    "packages/agent-factory-sdk/evals-regression/experiments",
  ];
  return (
    candidates.find((candidate) =>
      existsSync(join(repositoryPath, candidate)),
    ) ?? candidates[0]
  );
}

export function findRegisteredExperimentRepository(
  repositoryId: string,
): RegisteredExperimentRepository | null {
  return (
    listRegisteredExperimentRepositories().find(
      (repository) => repository.id === repositoryId,
    ) ?? null
  );
}

function absoluteRepoPath(
  repository: RegisteredExperimentRepository,
  relativeOrAbsolute: string,
): string {
  return isAbsolute(relativeOrAbsolute)
    ? relativeOrAbsolute
    : join(repository.path, relativeOrAbsolute);
}

async function listExperimentFiles(root: string): Promise<string[]> {
  if (!existsSync(root)) return [];
  const entries = await readdir(root, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = join(root, entry.name);
      if (entry.isDirectory()) return listExperimentFiles(entryPath);
      if (entry.isFile() && entry.name.endsWith(".experiment.ts")) {
        return [entryPath];
      }
      return [];
    }),
  );
  return files.flat().sort();
}

async function importTsDefault<T>(filePath: string): Promise<T> {
  try {
    await stat(filePath);
    const script = [
      `const mod = await import('./${basename(filePath)}');`,
      "if (!mod.default) throw new Error('Expected default export');",
      "console.log(JSON.stringify(mod.default));",
    ].join("\n");

    const { stdout } = await execFileAsync("bun", ["-e", script], {
      cwd: dirname(filePath),
      windowsHide: true,
      maxBuffer: 5 * 1024 * 1024,
    });

    return JSON.parse(stdout) as T;
  } catch (err) {
    return staticLoadDefaultObject<T>(filePath, err);
  }
}

function metricDirection(metric: string): ExperimentMetricDirection {
  return LOWER_IS_BETTER.has(metric) ? "lower_is_better" : "higher_is_better";
}

function directionFromOptimize(optimize: unknown): ExperimentMetricDirection {
  return optimize === "lower" ? "lower_is_better" : "higher_is_better";
}

function titleFromId(id: string): string {
  return id
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function normalizeEndpoint(id: "before" | "after", endpoint: unknown) {
  if (typeof endpoint === "string") {
    return {
      id,
      label: id === "before" ? "Before" : "After",
      ref: endpoint,
    };
  }
  if (endpoint && typeof endpoint === "object") {
    const record = endpoint as Record<string, unknown>;
    return {
      id,
      label:
        typeof record["label"] === "string"
          ? record["label"]
          : id === "before"
            ? "Before"
            : "After",
      ref: String(record["ref"] ?? ""),
    };
  }
  return { id, label: id, ref: "" };
}

function normalizeVariants(input: unknown): RepositoryExperimentDefinition["variants"] {
  if (Array.isArray(input)) {
    const before = normalizeEndpoint("before", input[0]);
    const after = normalizeEndpoint("after", input[1]);
    return [before, after];
  }
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    const baseline = normalizeEndpoint("before", record["baseline"] ?? record["before"]);
    const candidate = normalizeEndpoint("after", record["candidate"] ?? record["after"]);
    return [
      { ...baseline, id: "baseline" },
      { ...candidate, id: "candidate" },
    ];
  }
  return [normalizeEndpoint("before", undefined), normalizeEndpoint("after", undefined)];
}

function normalizeGuardrails(input: unknown) {
  if (!input) {
    return Object.entries(DEFAULT_GUARDRAILS).map(([metric, maxRegression]) => ({
      metric,
      direction: metricDirection(metric),
      maxRegression,
    }));
  }

  if (Array.isArray(input)) {
    return input.map((metric) => ({
      metric: String(metric),
      direction: metricDirection(String(metric)),
      maxRegression: DEFAULT_GUARDRAILS[String(metric)] ?? 0,
    }));
  }

  if (typeof input === "object") {
    return Object.entries(input as Record<string, unknown>).map(
      ([metric, rawConfig]) => {
        const config =
          rawConfig && typeof rawConfig === "object"
            ? (rawConfig as Record<string, unknown>)
            : {};
        const direction = metricDirection(metric);
        const maxDrop = Number(config["maxDrop"]);
        const maxIncrease = Number(config["maxIncrease"]);
        return {
          metric,
          direction,
          maxRegression:
            direction === "lower_is_better"
              ? (Number.isFinite(maxIncrease)
                  ? maxIncrease
                  : Number.isFinite(maxDrop)
                    ? maxDrop
                    : 0)
              : (Number.isFinite(maxDrop)
                  ? maxDrop
                  : Number.isFinite(maxIncrease)
                    ? maxIncrease
                    : 0),
        };
      },
    );
  }

  return [];
}

function normalizeGuardrailConfig(input: unknown): RepositoryExperimentGuardrailConfig | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>).map(([metric, raw]) => {
      const config = raw && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
      return [
        metric,
        {
          ...(Number.isFinite(Number(config["maxDrop"]))
            ? { maxDrop: Number(config["maxDrop"]) }
            : {}),
          ...(Number.isFinite(Number(config["maxIncrease"]))
            ? { maxIncrease: Number(config["maxIncrease"]) }
            : {}),
          ...(Number.isFinite(Number(config["maxIncreasePct"]))
            ? { maxIncreasePct: Number(config["maxIncreasePct"]) }
            : {}),
        },
      ];
    }),
  );
}

function normalizeCommand(input: unknown): RepositoryExperimentCommand | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  if (typeof record["command"] !== "string" || !record["command"].trim()) {
    return undefined;
  }
  return {
    command: record["command"].trim(),
    ...(typeof record["workingDirectory"] === "string" && record["workingDirectory"].trim()
      ? { workingDirectory: record["workingDirectory"].trim() }
      : {}),
    ...(Number.isFinite(Number(record["timeoutMs"]))
      ? { timeoutMs: Number(record["timeoutMs"]) }
      : {}),
  };
}

function normalizeServer(input: unknown): RepositoryExperimentServer | undefined {
  const command = normalizeCommand(input);
  if (!command || !input || typeof input !== "object" || Array.isArray(input)) return undefined;
  const record = input as Record<string, unknown>;
  if (typeof record["healthUrl"] !== "string" || !record["healthUrl"].trim()) {
    return undefined;
  }
  return {
    ...command,
    healthUrl: record["healthUrl"].trim(),
    ...(typeof record["portEnv"] === "string" && record["portEnv"].trim()
      ? { portEnv: record["portEnv"].trim() }
      : {}),
    ...(Number.isFinite(Number(record["readyTimeoutMs"]))
      ? { readyTimeoutMs: Number(record["readyTimeoutMs"]) }
      : {}),
  };
}

function normalizeMetricConfig(input: unknown, fallbackMetric: string): RepositoryExperimentMetricConfig {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    const primary =
      typeof record["primary"] === "string" && record["primary"].trim()
        ? record["primary"].trim()
        : fallbackMetric;
    return {
      primary,
      optimize: record["optimize"] === "lower" ? "lower" : "higher",
      ...(Array.isArray(record["secondary"])
        ? { secondary: record["secondary"].map((item) => String(item)) }
        : {}),
    };
  }

  return {
    primary: fallbackMetric,
    optimize: metricDirection(fallbackMetric) === "lower_is_better" ? "lower" : "higher",
  };
}

function normalizeMetricList(input: unknown, metricConfig: RepositoryExperimentMetricConfig): string[] {
  if (Array.isArray(input)) return input.map((item) => String(item));
  return [
    metricConfig.primary,
    ...(metricConfig.secondary ?? []),
    "successRate",
    "avgScore",
    "latencyMsAvg",
    "totalTokens",
    "costUsd",
  ].filter((item, index, all) => item && all.indexOf(item) === index);
}

function normalizeDataset(input: unknown, fallback: string) {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const record = input as Record<string, unknown>;
    return {
      name:
        typeof record["name"] === "string" && record["name"].trim()
          ? record["name"].trim()
          : fallback,
      snapshot: record["snapshot"] !== false,
    };
  }
  return { name: fallback, snapshot: true };
}

function normalizeExecution(input: unknown) {
  const record =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  return {
    repetitions: Math.max(1, Number(record["repetitions"]) || 1),
    caseConcurrency: Math.max(1, Number(record["caseConcurrency"]) || 1),
  };
}

function normalizeAdapter(input: unknown, legacyEval: unknown) {
  const record =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  const command = normalizeCommand(record ?? legacyEval);
  if (!command) return undefined;
  return {
    ...command,
    id:
      record && typeof record["id"] === "string" && record["id"].trim()
        ? record["id"].trim()
        : "legacy-command",
    ...(record && typeof record["parserVersion"] === "string"
      ? { parserVersion: record["parserVersion"] }
      : {}),
  };
}

function normalizeRuntime(input: unknown, prepare: unknown, server: unknown) {
  const record =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  const normalizedServer = normalizeServer(record?.["server"] ?? server);
  if (!normalizedServer) return undefined;
  const normalizedPrepare = normalizeCommand(record?.["prepare"] ?? prepare);
  return {
    isolation: "process" as const,
    ...(normalizedPrepare ? { prepare: normalizedPrepare } : {}),
    server: normalizedServer,
  };
}

async function staticLoadDefaultObject<T>(
  filePath: string,
  originalError: unknown,
): Promise<T> {
  const source = await readFile(filePath, "utf8");
  const suiteArg = extractCallArgument(source, "defineSuiteRegistry");
  if (suiteArg) return evaluateObjectLiteral(suiteArg) as T;

  const experimentArg = extractCallArgument(source, "experiment.gitCompare");
  if (experimentArg) {
    const raw = evaluateObjectLiteral(experimentArg) as Record<string, unknown>;
    const id = String(raw["id"] ?? "");
    const rawDataset = raw["dataset"] ?? raw["suite"];
    const dataset =
      typeof rawDataset === "string"
        ? rawDataset
        : rawDataset && typeof rawDataset === "object"
          ? String((rawDataset as Record<string, unknown>)["name"] ?? "")
          : "";
    const suite = typeof raw["suite"] === "string" ? raw["suite"] : undefined;
    const optimize = String(raw["optimize"] ?? "");
    return {
      id,
      name: typeof raw["name"] === "string" ? raw["name"] : titleFromId(id),
      type: "git_compare",
      repositoryId: typeof raw["repositoryId"] === "string" ? raw["repositoryId"] : undefined,
      datasetId: dataset,
      datasetName: dataset,
      dataset: normalizeDataset(rawDataset, dataset),
      ...(typeof raw["model"] === "string" && raw["model"].trim()
        ? { model: raw["model"].trim() }
        : {}),
      ...(suite ? { suiteId: suite } : {}),
      baselineVariantId: "before",
      variants: [
        normalizeEndpoint("before", raw["before"]),
        normalizeEndpoint("after", raw["after"]),
      ],
      primaryMetric: {
        name: optimize,
        direction: metricDirection(optimize),
      },
      metrics: Array.isArray(raw["metrics"])
        ? raw["metrics"].map((metric) => String(metric))
        : ["avg_score", "success_rate", optimize],
      guardrails: normalizeGuardrails(raw["guardrails"]),
      guardrailConfig: normalizeGuardrailConfig(raw["guardrails"]),
      prepare: normalizeCommand(raw["prepare"]),
      server: normalizeServer(raw["server"]),
      eval: normalizeCommand(raw["eval"]),
      runtime: normalizeRuntime(raw["runtime"], raw["prepare"], raw["server"]),
      adapter: normalizeAdapter(raw["adapter"], raw["eval"]),
      execution: normalizeExecution(raw["execution"]),
      metricConfig: normalizeMetricConfig(raw["metricConfig"], optimize),
      slices: Array.isArray(raw["slices"])
        ? raw["slices"].map((slice) => String(slice))
        : [],
    } as T;
  }

  throw originalError;
}

function extractCallArgument(source: string, callee: string): string | null {
  const start = source.indexOf(`${callee}(`);
  if (start < 0) return null;
  let depth = 0;
  let argumentStart = -1;
  for (let index = start + callee.length; index < source.length; index++) {
    const char = source[index];
    if (char === "(") {
      depth++;
      if (depth === 1) argumentStart = index + 1;
      continue;
    }
    if (char === ")") {
      depth--;
      if (depth === 0 && argumentStart >= 0) {
        return source.slice(argumentStart, index);
      }
    }
  }
  return null;
}

function evaluateObjectLiteral(source: string): unknown {
  return Function(`"use strict"; return (${source});`)();
}

function assertExperimentDefinition(
  value: RepositoryExperimentDefinition,
  filePath: string,
): RepositoryExperimentDefinition {
  if (!value || typeof value !== "object") {
    throw new Error(`Invalid experiment export in ${filePath}`);
  }
  if (!value.id || !value.name || (value.type && value.type !== "git_compare")) {
    throw new Error(
      `Experiment ${filePath} must use experiment.gitCompare({ id, dataset, before, after, optimize })`,
    );
  }
  const legacySuiteId = (value as RepositoryExperimentDefinition).suiteId;
  const datasetName = value.datasetName ?? value.datasetId ?? legacySuiteId;
  if (!datasetName) {
    throw new Error(`Experiment ${value.id} is missing dataset`);
  }
  const variants = normalizeVariants((value as unknown as { variants?: unknown }).variants);
  if (!variants[0].ref || !variants[1].ref) {
    throw new Error(`Experiment ${value.id} must define before/after variants`);
  }
  const metricConfig =
    value.metricConfig ??
    normalizeMetricConfig(
      (value as unknown as { metrics?: unknown }).metrics,
      value.primaryMetric?.name ?? "avgScore",
    );
  const primaryMetric = value.primaryMetric ?? {
    name: metricConfig.primary,
    direction: directionFromOptimize(metricConfig.optimize),
  };
  const metrics = normalizeMetricList((value as unknown as { metrics?: unknown }).metrics, metricConfig);
  return {
    ...value,
    type: "git_compare",
    datasetId: value.datasetId ?? datasetName,
    datasetName,
    dataset: normalizeDataset(
      (value as unknown as { dataset?: unknown }).dataset,
      datasetName,
    ),
    ...(legacySuiteId ? { suiteId: legacySuiteId } : {}),
    baselineVariantId: value.baselineVariantId ?? "before",
    variants,
    primaryMetric,
    metrics,
    guardrails: normalizeGuardrails(
      (value as unknown as { guardrails?: unknown }).guardrails ?? value.guardrailConfig,
    ),
    guardrailConfig:
      value.guardrailConfig ??
      normalizeGuardrailConfig((value as unknown as { guardrails?: unknown }).guardrails),
    metricConfig,
    prepare: value.prepare,
    server: value.server,
    eval: value.eval,
    runtime:
      value.runtime ??
      normalizeRuntime(undefined, value.prepare, value.server),
    adapter:
      value.adapter ??
      normalizeAdapter(undefined, value.eval),
    execution: normalizeExecution(value.execution),
    slices: value.slices ?? [],
  };
}

export async function loadSuiteRegistry(
  repository: RegisteredExperimentRepository,
): Promise<Record<string, RepositorySuiteDefinition>> {
  if (!repository.suiteRegistryPath) return {};
  const registryPath = absoluteRepoPath(repository, repository.suiteRegistryPath);
  if (!existsSync(registryPath)) return {};
  return importTsDefault<Record<string, RepositorySuiteDefinition>>(registryPath);
}

export async function listRepositoryExperiments(
  repository: RegisteredExperimentRepository,
): Promise<RepositoryExperimentSummary[]> {
  const root = absoluteRepoPath(repository, repository.experimentsPath);
  const files = await listExperimentFiles(root);
  const summaries: RepositoryExperimentSummary[] = [];

  for (const filePath of files) {
    const experiment = assertExperimentDefinition(
      await importTsDefault<RepositoryExperimentDefinition>(filePath),
      filePath,
    );
    summaries.push({
      id: experiment.id,
      name: experiment.name,
      datasetName: experiment.datasetName,
      ...(experiment.suiteId ? { suiteId: experiment.suiteId } : {}),
      baselineVariantId: experiment.baselineVariantId,
      primaryMetric: experiment.primaryMetric,
      filePath,
    });
  }

  return summaries.sort((left, right) => left.name.localeCompare(right.name));
}

export async function getRepositoryExperiment(
  repository: RegisteredExperimentRepository,
  experimentId: string,
): Promise<RepositoryExperimentDetail | null> {
  const root = absoluteRepoPath(repository, repository.experimentsPath);
  const files = await listExperimentFiles(root);
  const suites = await loadSuiteRegistry(repository);

  for (const filePath of files) {
    const experiment = assertExperimentDefinition(
      await importTsDefault<RepositoryExperimentDefinition>(filePath),
      filePath,
    );
    if (experiment.id !== experimentId) continue;
    return {
      repository,
      experiment,
      suite: experiment.suiteId ? suites[experiment.suiteId] ?? null : null,
      filePath,
    };
  }

  return null;
}

export function repositoryExperimentRoot(
  repository: RegisteredExperimentRepository,
): string {
  return dirname(absoluteRepoPath(repository, repository.experimentsPath));
}
