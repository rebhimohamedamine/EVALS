import { resolveEvalApiKey } from "./eval-client";

export type ExperimentMetricDirection = "higher_is_better" | "lower_is_better";

export type ExperimentPrimaryMetric = {
  name: string;
  direction: ExperimentMetricDirection;
};

export type ExperimentGuardrail = {
  metric: string;
  direction: ExperimentMetricDirection;
  maxRegression: number;
};

export type ExperimentGitVariant = {
  id: "before" | "after" | string;
  label: string;
  ref: string;
};

export type ExperimentSuiteDefinition = {
  id: string;
  name?: string;
  datasetName: string;
  workingDirectory: string;
  command: string;
  metrics?: string[];
  execution?: {
    caseConcurrency?: number;
    variantConcurrency?: number;
    timeoutMs?: number;
  };
};

export type ExperimentSuiteRegistry = Record<string, ExperimentSuiteDefinition>;

export type ExperimentCommandDefinition = {
  command: string;
  workingDirectory?: string;
  timeoutMs?: number;
};

export type ExperimentServerDefinition = ExperimentCommandDefinition & {
  healthUrl: string;
  portEnv?: string;
  readyTimeoutMs?: number;
};

export type ExperimentMetricConfig = {
  primary: string;
  optimize: "higher" | "lower";
  secondary?: string[];
};

export type ExperimentDatasetDefinition = {
  name: string;
  snapshot?: boolean;
};

export type ExperimentRuntimeDefinition = {
  isolation: "process";
  prepare?: ExperimentCommandDefinition;
  server: ExperimentServerDefinition;
};

export type ExperimentAdapterDefinition = ExperimentCommandDefinition & {
  id: string;
  parserVersion?: string;
};

export type ExperimentExecutionDefinition = {
  repetitions?: number;
  caseConcurrency?: number;
};

export type ExperimentGuardrailConfig = Record<
  string,
  { maxDrop?: number; maxIncrease?: number; maxIncreasePct?: number }
>;

export type GitCompareEndpoint =
  | string
  | {
      ref: string;
      label?: string;
    };

export type GitCompareExperimentInput = {
  id: string;
  name?: string;
  repositoryId?: string;
  datasetId?: string;
  dataset?: string | ExperimentDatasetDefinition;
  model?: string;
  /** @deprecated Use dataset. */
  suite?: string;
  before?: GitCompareEndpoint;
  after?: GitCompareEndpoint;
  variants?: {
    baseline: GitCompareEndpoint;
    candidate: GitCompareEndpoint;
  };
  optimize?: string;
  metrics?: string[];
  metricConfig?: ExperimentMetricConfig;
  guardrails?: string[] | ExperimentGuardrailConfig;
  prepare?: ExperimentCommandDefinition;
  server?: ExperimentServerDefinition;
  eval?: ExperimentCommandDefinition;
  runtime?: ExperimentRuntimeDefinition;
  adapter?: ExperimentAdapterDefinition;
  execution?: ExperimentExecutionDefinition;
  slices?: string[];
};

export type ExperimentDefinition = {
  id: string;
  name: string;
  type: "git_compare";
  repositoryId?: string;
  datasetId?: string;
  datasetName: string;
  dataset: ExperimentDatasetDefinition;
  model?: string;
  /** @deprecated Use datasetName. */
  suiteId?: string;
  baselineVariantId: "before";
  variants: [ExperimentGitVariant, ExperimentGitVariant];
  primaryMetric: ExperimentPrimaryMetric;
  metrics: string[];
  guardrails: ExperimentGuardrail[];
  guardrailConfig?: ExperimentGuardrailConfig;
  prepare?: ExperimentCommandDefinition;
  server?: ExperimentServerDefinition;
  eval?: ExperimentCommandDefinition;
  metricConfig?: ExperimentMetricConfig;
  runtime?: ExperimentRuntimeDefinition;
  adapter?: ExperimentAdapterDefinition;
  execution: Required<ExperimentExecutionDefinition>;
  slices: string[];
};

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

function titleFromId(id: string): string {
  return id
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function metricDirection(metric: string): ExperimentMetricDirection {
  return LOWER_IS_BETTER.has(metric) ? "lower_is_better" : "higher_is_better";
}

function normalizeEndpoint(
  id: "before" | "after",
  endpoint: GitCompareEndpoint,
): ExperimentGitVariant {
  if (typeof endpoint === "string") {
    return {
      id,
      label: id === "before" ? "Before" : "After",
      ref: endpoint,
    };
  }

  return {
    id,
    label: endpoint.label ?? (id === "before" ? "Before" : "After"),
    ref: endpoint.ref,
  };
}

function normalizeGuardrails(
  input: GitCompareExperimentInput["guardrails"],
): ExperimentGuardrail[] {
  if (!input) {
    return Object.entries(DEFAULT_GUARDRAILS).map(
      ([metric, maxRegression]) => ({
        metric,
        direction: metricDirection(metric),
        maxRegression,
      }),
    );
  }

  if (Array.isArray(input)) {
    return input.map((metric) => ({
      metric,
      direction: metricDirection(metric),
      maxRegression: DEFAULT_GUARDRAILS[metric] ?? 0,
    }));
  }

  return Object.entries(input).map(([metric, config]) => ({
    metric,
    direction: metricDirection(metric),
    maxRegression:
      metricDirection(metric) === "lower_is_better"
        ? (config.maxIncrease ?? config.maxIncreasePct ?? config.maxDrop ?? 0)
        : (config.maxDrop ?? config.maxIncrease ?? 0),
  }));
}

export function defineSuiteRegistry(
  registry: ExperimentSuiteRegistry,
): ExperimentSuiteRegistry {
  return registry;
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${resolveEvalApiKey()}` };
}

function isDirectExperimentRun(): boolean {
  if (process.env["RESULT_PATH"] || process.env["EXPERIMENT_PROBE_ONLY"]) {
    return false;
  }
  const entrypoint = process.argv[1] ?? "";
  return /\.experiment\.ts$/i.test(entrypoint);
}

async function startExperimentRun(
  definition: ExperimentDefinition,
): Promise<void> {
  const baseUrl = process.env["EVAL_BASE_URL"] ?? "http://localhost:4097";
  const repositoryId = process.env["EXPERIMENT_REPOSITORY_ID"] ?? "qwery-core";
  const model = process.env["EVAL_MODEL"] ?? "ollama-cloud/minimax-m2.5";
  const root = baseUrl.replace(/\/$/, "");
  const [before, after] = definition.variants;
  const response = await fetch(
    `${root}/repositories/${encodeURIComponent(repositoryId)}/experiments/${encodeURIComponent(definition.id)}/runs`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({
        model,
        before: before.ref,
        after: after.ref,
        keepWorktrees: process.env["EXPERIMENT_KEEP_WORKTREES"] === "1",
      }),
    },
  );
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Failed to start experiment ${definition.id} (${response.status}): ${text}`,
    );
  }

  const created = JSON.parse(text) as { run?: { id?: string } };
  const runId = created.run?.id;
  if (!runId) {
    console.log(text);
    return;
  }

  console.log(`Experiment ${definition.id} started: ${runId}`);
  console.log(`before=${before.ref}`);
  console.log(`after=${after.ref}`);
  printExperimentRun(await waitForExperimentRun(root, runId));
}

type ExperimentRunVariantStatus = {
  variantId: string;
  status: string;
};

type ExperimentRunComparison = {
  diagnostics?: { conclusion?: string | null; valid?: boolean | null } | null;
  summary?: unknown;
  operational?: unknown;
};

type ExperimentRunStatusPayload = {
  id?: string;
  status?: string;
  errorMessage?: string;
  datasetName?: string;
  variants?: ExperimentRunVariantStatus[];
  comparison?: ExperimentRunComparison;
};

async function waitForExperimentRun(
  baseUrl: string,
  runId: string,
): Promise<ExperimentRunStatusPayload> {
  const timeoutMs = Number(
    process.env["EXPERIMENT_WAIT_TIMEOUT_MS"] ?? 60 * 60 * 1000,
  );
  const intervalMs = Number(
    process.env["EXPERIMENT_POLL_INTERVAL_MS"] ?? 10000,
  );
  const startedAt = Date.now();
  let lastStatus = "";

  while (Date.now() - startedAt < timeoutMs) {
    const response = await fetch(
      `${baseUrl}/repositories/experiment-runs/${encodeURIComponent(runId)}`,
      { headers: authHeaders() },
    );
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Failed to poll experiment ${runId} (${response.status}): ${text}`,
      );
    }

    const payload = JSON.parse(text) as { run?: ExperimentRunStatusPayload };
    const run = payload.run;
    if (!run)
      throw new Error(`Experiment poll response is missing run: ${text}`);
    const variants = Array.isArray(run["variants"])
      ? run["variants"]
          .map(
            (variant: ExperimentRunVariantStatus) =>
              `${variant.variantId}=${variant.status}`,
          )
          .join(", ")
      : "";
    const statusLine = `${run["status"]} [${variants}]`;
    if (statusLine !== lastStatus) {
      console.log(statusLine);
      lastStatus = statusLine;
    }

    if (["completed", "failed", "cancelled"].includes(String(run["status"]))) {
      return run;
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`Timed out waiting for experiment ${runId}`);
}

function printExperimentRun(run: ExperimentRunStatusPayload): void {
  if (run["status"] !== "completed") {
    console.log(
      JSON.stringify(
        {
          id: run["id"],
          status: run["status"],
          errorMessage: run["errorMessage"],
          variants: run["variants"],
        },
        null,
        2,
      ),
    );
    return;
  }

  const comparison = run["comparison"] ?? {};
  console.log(
    JSON.stringify(
      {
        id: run["id"],
        status: run["status"],
        datasetName: run["datasetName"],
        conclusion: comparison.diagnostics?.conclusion ?? null,
        valid: comparison.diagnostics?.valid ?? null,
        summary: comparison.summary ?? null,
        operational: comparison.operational ?? null,
        diagnostics: comparison.diagnostics ?? null,
      },
      null,
      2,
    ),
  );
}

export const experiment = {
  gitCompare(input: GitCompareExperimentInput): ExperimentDefinition {
    const datasetDefinition =
      typeof input.dataset === "string"
        ? { name: input.dataset, snapshot: true }
        : (input.dataset ??
          (input.suite ? { name: input.suite, snapshot: true } : undefined));
    const datasetName = datasetDefinition?.name;
    if (!datasetName) {
      throw new Error("experiment.gitCompare requires dataset");
    }
    const baseline = input.variants?.baseline ?? input.before;
    const candidate = input.variants?.candidate ?? input.after;
    if (!baseline || !candidate) {
      throw new Error(
        "experiment.gitCompare requires variants.baseline/candidate or before/after",
      );
    }
    const metricConfig =
      input.metricConfig ??
      (input.optimize
        ? {
            primary: input.optimize,
            optimize:
              metricDirection(input.optimize) === "lower_is_better"
                ? ("lower" as const)
                : ("higher" as const),
            secondary: input.metrics?.filter(
              (metric) => metric !== input.optimize,
            ),
          }
        : undefined);
    if (!metricConfig) {
      throw new Error(
        "experiment.gitCompare requires metrics.primary or optimize",
      );
    }
    const runtime =
      input.runtime ??
      (input.server
        ? {
            isolation: "process" as const,
            ...(input.prepare ? { prepare: input.prepare } : {}),
            server: input.server,
          }
        : undefined);
    const adapter =
      input.adapter ??
      (input.eval
        ? {
            id: "legacy-command",
            ...input.eval,
          }
        : undefined);

    const definition: ExperimentDefinition = {
      id: input.id,
      name: input.name ?? titleFromId(input.id),
      type: "git_compare",
      ...(input.repositoryId ? { repositoryId: input.repositoryId } : {}),
      datasetId: input.datasetId ?? datasetName,
      datasetName,
      dataset: {
        name: datasetName,
        snapshot: datasetDefinition.snapshot ?? true,
      },
      ...(input.model ? { model: input.model } : {}),
      ...(input.suite ? { suiteId: input.suite } : {}),
      baselineVariantId: "before",
      variants: [
        normalizeEndpoint("before", baseline),
        normalizeEndpoint("after", candidate),
      ],
      primaryMetric: {
        name: metricConfig.primary,
        direction: metricDirection(metricConfig.primary),
      },
      metrics: input.metrics ?? [
        metricConfig.primary,
        ...(metricConfig.secondary ?? []),
      ],
      guardrails: normalizeGuardrails(input.guardrails),
      ...(input.guardrails && !Array.isArray(input.guardrails)
        ? { guardrailConfig: input.guardrails }
        : {}),
      ...(input.prepare ? { prepare: input.prepare } : {}),
      ...(input.server ? { server: input.server } : {}),
      ...(input.eval ? { eval: input.eval } : {}),
      ...(runtime ? { runtime } : {}),
      ...(adapter ? { adapter } : {}),
      execution: {
        repetitions: Math.max(1, input.execution?.repetitions ?? 1),
        caseConcurrency: Math.max(1, input.execution?.caseConcurrency ?? 1),
      },
      metricConfig,
      slices: input.slices ?? [],
    };

    if (isDirectExperimentRun()) {
      void startExperimentRun(definition).catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      });
    }

    return definition;
  },
};
