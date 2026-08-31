import { EvalClient } from "./eval-client";
import { resolveBirdDuckdbDatabasePath } from "./bird-datasource-resolve";
import { buildBenchmarkRunMeta } from "./benchmark-series-meta";
import { loadBenchmark } from "./benchmarks";
import type {
  BenchmarkRunMeta,
  BuiltInMetricsConfig,
  EvalConnector,
  EvalDatasetLike,
  EvalSuiteAgentConfig,
  EvalSuiteMetricId,
  EvalSuiteRunCaseResult,
  EvalSuiteRunConfig,
  EvalSuiteRunResult,
  InlineOutput,
  MetricScore,
} from "./types";

const NO_COLOR =
  typeof process !== "undefined" &&
  (process.env.NO_COLOR || !process.stdout?.isTTY);

function green(s: string) {
  return NO_COLOR ? s : `\x1b[32m${s}\x1b[0m`;
}
function red(s: string) {
  return NO_COLOR ? s : `\x1b[31m${s}\x1b[0m`;
}
function yellow(s: string) {
  return NO_COLOR ? s : `\x1b[33m${s}\x1b[0m`;
}
function bold(s: string) {
  return NO_COLOR ? s : `\x1b[1m${s}\x1b[0m`;
}
function dim(s: string) {
  return NO_COLOR ? s : `\x1b[2m${s}\x1b[0m`;
}

type NormalizedDataset = {
  name: string;
  rows: EvalDatasetLike[];
  sourceDatasetId?: string;
  sourceVersionId?: string;
  reuseExampleIds?: string[];
  sourceMetadata?: Record<string, unknown>;
};

type ResolvedConfig = {
  metricPacks: string[];
  metrics: string[];
  extractors: string[];
  legacyMetrics: BuiltInMetricsConfig;
};

type ConnectorExecution = {
  output: string;
  responseBody?: unknown;
  selectedOutput?: unknown;
};

type BenchmarkExampleLike = {
  id?: string;
  input?: string;
  groundTruth?: string;
  goldenOutput?: string;
  output?: unknown;
  context?: EvalDatasetLike["context"] | null;
  helpers?: EvalDatasetLike["helpers"] | null;
  expectedTools?: EvalDatasetLike["expectedTools"] | null;
  metadata?: Record<string, unknown> | null;
};

const PROFILE_EXTRACTORS: Record<string, string[]> = {
  default: ["finalAnswer"],
  comprehensive: ["sql", "finalAnswer", "toolCalls"],
};

const METRIC_PACKS: Record<
  string,
  { metrics: EvalSuiteMetricId[]; extractors: string[] }
> = {
  sql: {
    metrics: [
      "sql_exact_match",
      "sql_normalized_match",
      "sql_syntax_valid",
      "sql_execution_valid",
      "execution_accuracy",
    ],
    extractors: ["sql", "finalAnswer", "toolCalls"],
  },
  // Replaces "sql" for new runs: execution_accuracy plus four parser-derived
  // F1s (table/column/join/predicate) and one LLM-judged decomposition
  // score, instead of the old pack's brittle string-match checks.
  "sql-fine-grained": {
    metrics: [
      "execution_accuracy",
      "table_retrieval_f1",
      "column_mapping_f1",
      "join_key_f1",
      "predicate_f1",
      "query_decomposition_score",
    ],
    extractors: ["sql", "finalAnswer", "toolCalls"],
  },
  agent: {
    metrics: ["goal_completion", "faithfulness"],
    extractors: ["finalAnswer", "toolCalls"],
  },
  chart: {
    metrics: ["chart_type_match", "chart_data_present"],
    extractors: ["chart", "finalAnswer", "toolCalls"],
  },
};

function unique(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

async function normalizeDataset(
  input: EvalSuiteRunConfig,
  client: EvalClient,
  baseUrl: string,
): Promise<NormalizedDataset> {
  const datasetInput = input.dataset as unknown;

  if (Array.isArray(datasetInput)) {
    return {
      name: input.datasetName ?? input.benchmark ?? "eval-suite",
      rows: datasetInput,
    };
  }

  if (datasetInput && typeof datasetInput === "object") {
    const record = datasetInput as {
      name?: string;
      rows?: EvalDatasetLike[];
      goldens?: EvalDatasetLike[];
      dataset?: { name?: string; rows?: EvalDatasetLike[] };
    };

    if (Array.isArray(record.rows)) {
      return {
        name:
          input.datasetName ?? record.name ?? input.benchmark ?? "eval-suite",
        rows: record.rows,
      };
    }

    if (Array.isArray(record.goldens)) {
      return {
        name:
          input.datasetName ?? record.name ?? input.benchmark ?? "eval-suite",
        rows: record.goldens,
      };
    }

    if (record.dataset && Array.isArray(record.dataset.rows)) {
      return {
        name:
          input.datasetName ??
          record.dataset.name ??
          record.name ??
          input.benchmark ??
          "eval-suite",
        rows: record.dataset.rows,
      };
    }
  }

  if (input.datasetName) {
    const dataset = await client.getDataset({
      name: input.datasetName,
      projectId: input.projectId,
    });
    const content = await client.getDatasetContent({
      datasetId: dataset.id,
    });

    if (content.rows.length === 0) {
      throw new Error(
        `[evalSuite.run] dataset "${input.datasetName}" has no rows`,
      );
    }

    return {
      name: dataset.name,
      rows: content.rows.map((row, index) => ({
        id: row.id ?? `case-${index + 1}`,
        input: row.input,
        groundTruth: row.groundTruth ?? "",
        output: row.output,
        metadata: row.metadata,
      })),
      sourceDatasetId: dataset.id,
      sourceVersionId: content.version.id,
      sourceMetadata: dataset.sourceMetadata,
      reuseExampleIds: content.rows.map(
        (row, index) => row.id ?? `case-${index + 1}`,
      ),
    };
  }

  if (input.benchmark) {
    const loaded = await loadBenchmark(
      input.benchmark as never,
      {
        baseUrl,
        projectId: input.projectId,
        ...(input.benchmarkOptions ?? {}),
      } as never,
    );

    if (!loaded.dataset?.id) {
      throw new Error(
        `[evalSuite.run] benchmark "${input.benchmark}" did not return a dataset id`,
      );
    }

    const returnedRows = limitRows(
      normalizeBenchmarkExamples(loaded.examples),
      input.benchmarkOptions?.limit,
    );
    if (returnedRows.length > 0) {
      return {
        name:
          input.datasetName ??
          loaded.dataset.name ??
          input.benchmark ??
          "eval-suite",
        sourceMetadata: loaded.sourceMetadata,
        rows: returnedRows.map((row, index) => ({
          id: row.id ?? `case-${index + 1}`,
          input: row.input ?? "",
          groundTruth: row.groundTruth ?? row.goldenOutput ?? "",
          output: row.output,
          context: row.context ?? undefined,
          helpers: row.helpers ?? undefined,
          expectedTools: row.expectedTools ?? undefined,
          metadata: row.metadata ?? undefined,
        })),
        sourceDatasetId: loaded.dataset.id,
        sourceVersionId: loaded.versionId,
        reuseExampleIds: returnedRows.map(
          (row, index) => row.id ?? `case-${index + 1}`,
        ),
      };
    }

    const content = await client.getDatasetContent({
      datasetId: loaded.dataset.id,
      ...(loaded.versionId ? { versionId: loaded.versionId } : {}),
    });

    const contentRows = limitRows(content.rows, input.benchmarkOptions?.limit);

    return {
      name:
        input.datasetName ??
        loaded.dataset.name ??
        input.benchmark ??
        "eval-suite",
      sourceMetadata: loaded.sourceMetadata ?? content.dataset.sourceMetadata,
      rows: contentRows.map((row, index) => ({
        id: row.id ?? `case-${index + 1}`,
        input: row.input,
        groundTruth: row.groundTruth ?? "",
        output: row.output,
        context: undefined,
        helpers: undefined,
        metadata: row.metadata,
      })),
      sourceDatasetId: loaded.dataset.id,
      sourceVersionId: loaded.versionId,
      reuseExampleIds: contentRows.map(
        (row, index) => row.id ?? `case-${index + 1}`,
      ),
    };
  }

  throw new Error(
    "[evalSuite.run] dataset must be provided unless benchmark loading is configured",
  );
}

function normalizeBenchmarkExamples(examples: unknown): BenchmarkExampleLike[] {
  if (!Array.isArray(examples)) return [];
  return examples
    .filter((example): example is BenchmarkExampleLike =>
      Boolean(example && typeof example === "object"),
    )
    .filter((example) => typeof example.input === "string");
}

function limitRows<T>(rows: T[], limit: unknown): T[] {
  const parsed = typeof limit === "number" ? limit : Number(limit);
  return Number.isFinite(parsed) && parsed > 0 ? rows.slice(0, parsed) : rows;
}

function categoryForMetric(metric: string): keyof BuiltInMetricsConfig {
  if (metric.startsWith("sql_")) return "sql";
  if (
    [
      "table_retrieval_f1",
      "column_mapping_f1",
      "join_key_f1",
      "predicate_f1",
      "query_decomposition_score",
      "execution_accuracy",
      "sql_execution_valid",
    ].includes(metric)
  ) {
    return "sql";
  }
  if (metric.startsWith("chart_")) return "chart";
  if (metric.startsWith("tool_")) return "tool";
  if (
    [
      "faithfulness",
      "relevance",
      "instruction_adherence",
      "tool_selection_accuracy",
      "argument_correctness",
      "reasoning_quality",
      "context_precision",
      "context_recall",
      "execution_success_rate",
      "exception_rate",
      "runtime_ms",
      "latency_ms",
      "retry_count",
    ].includes(metric)
  ) {
    return "span";
  }
  if (
    [
      "soft_f1",
      "recovery_success",
      "cost_per_trace",
      "time_to_final_answer_ms",
      "failure_mode",
      "tool_efficiency",
      "agentic_planning_quality",
      "goal_completion",
      "trajectory_quality",
      "answer_correctness",
      "final_answer_faithfulness",
    ].includes(metric)
  ) {
    return "trace";
  }
  if (
    [
      "task_completion_rate",
      "session_satisfaction_proxy",
      "cost_per_success",
      "session_success",
      "consistency",
      "context_retention",
      "user_correction_recovery",
    ].includes(metric)
  ) {
    return "session";
  }
  return "overall";
}

function resolveConfig(config: EvalSuiteRunConfig): ResolvedConfig {
  const metricPacks = unique([
    ...(config.benchmark?.startsWith("bird") ? ["sql"] : []),
    ...(config.metricPacks ?? []),
  ]);

  const metrics = unique([
    ...metricPacks.flatMap((pack) => METRIC_PACKS[pack]?.metrics ?? []),
    ...(config.metrics ?? []),
  ]);

  const extractors = unique([
    ...(PROFILE_EXTRACTORS[config.profile ?? "default"] ?? ["finalAnswer"]),
    ...metricPacks.flatMap((pack) => METRIC_PACKS[pack]?.extractors ?? []),
    ...metrics.flatMap((metric) =>
      metric.startsWith("sql_")
        ? ["sql"]
        : metric.startsWith("chart_")
          ? ["chart"]
          : metric === "faithfulness" || metric === "goal_completion"
            ? ["finalAnswer"]
            : [],
    ),
  ]);

  const legacyMetrics: BuiltInMetricsConfig = {
    sql: [],
    chart: [],
    tool: [],
    overall: [],
    span: [],
    trace: [],
    session: [],
  };

  for (const metric of metrics) {
    const category = categoryForMetric(metric);
    const bucket = legacyMetrics[category] ?? [];
    (bucket as string[]).push(metric);
    legacyMetrics[category] = bucket as never;
  }

  return { metricPacks, metrics, extractors, legacyMetrics };
}

function renderTemplate(
  template: unknown,
  values: Record<string, unknown>,
): unknown {
  if (typeof template === "string") {
    const exactMatch = template.match(/^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/);
    if (exactMatch?.[1]) {
      const value = valueAtPath(values, exactMatch[1]);
      return value ?? "";
    }

    return template.replace(
      /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g,
      (_, key: string) => {
        const value = key.split(".").reduce<unknown>((current, part) => {
          if (!current || typeof current !== "object") return undefined;
          return (current as Record<string, unknown>)[part];
        }, values);
        if (typeof value === "string") return value;
        if (value === null || value === undefined) return "";
        return JSON.stringify(value);
      },
    );
  }
  if (Array.isArray(template)) {
    return template.map((value) => renderTemplate(value, values));
  }
  if (template && typeof template === "object") {
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(
        ([key, value]) => [key, renderTemplate(value, values)],
      ),
    );
  }
  return template;
}

function valueAtPath(input: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, part) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[part];
  }, input);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseInput(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return { question: input, value: input };
  }
}

function stringifyOutput(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function templateContext(row: EvalDatasetLike): Record<string, unknown> {
  const metadata = row.metadata ?? {};
  const databaseId =
    metadata["birdDbId"] ??
    metadata["spiderDbId"] ??
    metadata["wikiSqlTableId"] ??
    metadata["spider2LiteDb"] ??
    metadata["benchmarkTask"];
  const question =
    metadata["birdQuestion"] ??
    metadata["spiderQuestion"] ??
    metadata["wikiSqlQuestion"] ??
    metadata["spider2LiteQuestion"];
  const goldenSql =
    metadata["birdGoldenSql"] ??
    metadata["birdGroundTruthSql"] ??
    metadata["spiderGoldenSql"] ??
    metadata["wikiSqlGoldenSql"] ??
    metadata["spider2LiteGoldenSql"];
  const datasourcePath = metadata["datasourcePath"] ?? metadata["sqlitePath"];
  const duckdbPath = metadata["duckdbPath"];
  const datasources = resolveTemplateDatasources(metadata);

  return {
    input: parseInput(row.input),
    rawInput: stringifyOutput(row.input),
    context: row.context ?? null,
    groundTruth: row.groundTruth ?? row.goldenOutput ?? "",
    helpers: row.helpers ?? null,
    metadata,
    datasources,
    datasource: datasources[0] ?? null,
    benchmark: {
      id: metadata["benchmarkId"],
      name: metadata["benchmarkName"],
      split: metadata["benchmarkSplit"],
      task: metadata["benchmarkTask"],
      databaseId,
      datasourcePath,
      datasourceRoot: metadata["datasourceRoot"],
      sqlitePath: datasourcePath,
      duckdbPath,
      databaseDescriptionPath: metadata["databaseDescriptionPath"],
      question,
      evidence: metadata["birdEvidence"],
      difficulty: metadata["birdDifficulty"],
      goldenSql,
      datasources,
      datasource: datasources[0] ?? null,
    },
  };
}

function resolveTemplateDatasources(
  metadata: Record<string, unknown>,
): unknown[] {
  const direct = metadata["datasources"];
  if (Array.isArray(direct)) return direct;

  const datasource = metadata["datasource"];
  if (datasource && typeof datasource === "object") return [datasource];

  const duckdbPath = metadata["duckdbPath"];
  if (typeof duckdbPath === "string" && duckdbPath.length > 0) {
    return [duckDbDatasourceFromPath(duckdbPath, metadata)];
  }

  const birdDuckdbPath = resolveBirdDuckdbDatabasePath(metadata);
  if (birdDuckdbPath) {
    return [duckDbDatasourceFromPath(birdDuckdbPath, metadata)];
  }

  const beaverDbId = metadata["beaverDbId"];
  if (typeof beaverDbId === "string" && beaverDbId.length > 0) {
    return [mysqlDatasourceFromBeaverDbId(beaverDbId)];
  }

  return [];
}

// BEAVER rows carry no per-row connection info in their stored metadata (that
// would require re-uploading every example just to attach it) — instead the
// MySQL connection is fully deterministic from beaverDbId alone, using the
// exact same per-database scoped-user convention evals/evaluation/beaver-mysql.ts
// (qwery-core) provisions: username "beaver_<dbId>", one shared password, one
// shared host/port for the whole local container. Keep these env var names in
// sync with that file if either changes.
function mysqlDatasourceFromBeaverDbId(dbId: string): Record<string, unknown> {
  return {
    name: dbId,
    provider: "mysql",
    driver: "mysql.default",
    kind: "remote",
    config: {
      host: process.env["BEAVER_MYSQL_HOST"] ?? "127.0.0.1",
      port: Number(process.env["BEAVER_MYSQL_PORT"] ?? 3307),
      username: `beaver_${dbId}`,
      password:
        process.env["BEAVER_MYSQL_SCOPED_PASSWORD"] ?? "beaver-scoped-eval",
      database: dbId,
      ssl: false,
    },
  };
}

function duckDbDatasourceFromPath(
  database: string,
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const name =
    metadata["wikiSqlTableId"] ??
    metadata["spiderDbId"] ??
    metadata["birdDbId"] ??
    metadata["benchmarkTask"] ??
    "benchmark-duckdb";

  return {
    name: String(name),
    provider: "duckdb",
    driver: "duckdb.default",
    kind: "embedded",
    config: { database },
  };
}

// Benchmark agents (e.g. text-to-SQL over BIRD) routinely take several
// minutes per case once schema exploration, retries, and SQL execution are
// included — a low per-connector timeoutMs (default 30s, see
// createEvalConnector) would otherwise abort a healthy run. Enforce the same
// floor the evals pipeline runner uses so a stored connector's timeout
// can only raise, never lower, the effective timeout for a benchmark run.
const DEFAULT_EVAL_CONNECTOR_TIMEOUT_MS = 600_000;

async function executeConnector(
  connector: EvalConnector,
  row: EvalDatasetLike,
): Promise<ConnectorExecution> {
  const payload = renderTemplate(
    connector.config.payloadTemplate,
    templateContext(row),
  );
  const timeoutMs = Math.max(
    connector.config.timeoutMs,
    DEFAULT_EVAL_CONNECTOR_TIMEOUT_MS,
  );

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= connector.config.retries; attempt += 1) {
    const started = Date.now();
    try {
      const response = await fetch(connector.config.url, {
        method: connector.config.method,
        headers: {
          "Content-Type": "application/json",
          ...connector.config.headers,
        },
        body:
          connector.config.method === "GET"
            ? undefined
            : JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(
          `Connector HTTP ${response.status}: ${await response.text()}`,
        );
      }
      const body = (await response.json()) as unknown;
      const output = connector.config.responsePath
        ? valueAtPath(body, connector.config.responsePath)
        : body;
      return {
        output: stringifyOutput(output),
        responseBody: body,
        selectedOutput: output,
      };
    } catch (error) {
      // DOMException (thrown by AbortSignal.timeout) doesn't reliably satisfy
      // `instanceof Error` across runtimes, so check `.name` on the raw value.
      const errorName = (error as { name?: unknown } | null)?.name;
      const elapsedMs = Date.now() - started;
      lastError =
        errorName === "TimeoutError" || errorName === "AbortError"
          ? new Error(
              `Connector request timed out after ${timeoutMs}ms (${connector.config.method} ${connector.config.url}, elapsed ${elapsedMs}ms). Increase the connector's timeoutMs if the agent finishes successfully after this.`,
            )
          : error instanceof Error
            ? error
            : new Error(String(error));
      if (attempt < connector.config.retries) {
        await delay(Math.pow(2, attempt) * 100);
      }
    }
  }
  throw lastError ?? new Error("Connector execution failed");
}

function renderProgress(current: number, total: number, label: string) {
  const width = 24;
  const ratio = total === 0 ? 0 : current / total;
  const filled = Math.round(width * ratio);
  const bar = `${"#".repeat(filled)}${"-".repeat(width - filled)}`;
  const line = `\r${dim("[")}${bar}${dim("]")} ${String(current).padStart(
    String(total).length,
    " ",
  )}/${total} ${label}`;
  process.stdout.write(line);
  if (current >= total) {
    process.stdout.write("\n");
  }
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function printTable(headers: string[], rows: string[][]) {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const headerLine = headers
    .map((header, index) => header.padEnd(widths[index] ?? header.length))
    .join("  ");
  console.log(bold(headerLine));
  for (const row of rows) {
    console.log(
      row
        .map((cell, index) => cell.padEnd(widths[index] ?? cell.length))
        .join("  "),
    );
  }
}

function summarizeMetrics(results: EvalSuiteRunCaseResult[]) {
  const buckets = new Map<
    string,
    { category: string; count: number; pass: number; score: number }
  >();

  for (const result of results) {
    for (const metric of result.metrics) {
      const current = buckets.get(metric.name) ?? {
        category: metric.category,
        count: 0,
        pass: 0,
        score: 0,
      };
      current.count += 1;
      current.pass += metric.passed ? 1 : 0;
      current.score += metric.score;
      buckets.set(metric.name, current);
    }
  }

  return [...buckets.entries()]
    .map(([metric, bucket]) => ({
      metric,
      category: bucket.category,
      avgScore: bucket.count > 0 ? bucket.score / bucket.count : 0,
      passRate: bucket.count > 0 ? bucket.pass / bucket.count : 0,
    }))
    .sort((a, b) => a.metric.localeCompare(b.metric));
}

function summarizeArtifacts(results: EvalSuiteRunCaseResult[]) {
  const total = results.length;
  const counters = [
    {
      artifact: "sql",
      extracted: results.filter((row) => Boolean(row.artifacts?.sql)).length,
    },
    {
      artifact: "finalAnswer",
      extracted: results.filter((row) => Boolean(row.artifacts?.finalAnswer))
        .length,
    },
    {
      artifact: "toolCalls",
      extracted: results.filter(
        (row) => (row.artifacts?.toolCalls?.length ?? 0) > 0,
      ).length,
    },
    {
      artifact: "chart",
      extracted: results.filter((row) => Boolean(row.artifacts?.chartSpec))
        .length,
    },
  ];

  return counters.map((counter) => ({ ...counter, total }));
}

function benchmarkMeta(
  config: EvalSuiteRunConfig,
  dataset: NormalizedDataset,
): BenchmarkRunMeta | undefined {
  if (!config.benchmark) return undefined;
  return buildBenchmarkRunMeta({
    configBenchmark: config.benchmark,
    datasetName: dataset.name,
    sourceMetadata: dataset.sourceMetadata,
  });
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function resolveBatchSize(config: EvalSuiteRunConfig): number {
  const configured =
    config.resultSubmissionBatchSize ??
    Number(process.env.EVAL_RESULT_SUBMISSION_BATCH_SIZE);
  return Number.isFinite(configured) && configured > 0
    ? Math.floor(configured)
    : 25;
}

async function mapWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const result = new Array<R>(items.length);
  let cursor = 0;
  const safeConcurrency = Math.max(1, Math.min(concurrency, items.length));

  const runners = Array.from({ length: safeConcurrency }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      result[index] = await worker(items[index]!, index);
    }
  });

  await Promise.all(runners);
  return result;
}

export async function runEvalSuite(
  config: EvalSuiteRunConfig,
): Promise<EvalSuiteRunResult> {
  const baseUrl =
    config.baseUrl ?? process.env.EVAL_BASE_URL ?? "http://localhost:4097";
  const client = new EvalClient(baseUrl);

  // Set by the backend when replaying this exact command to rerun specific
  // cases (see RerunEvaluationCasesUseCase) — scope to just those example
  // ids and target the existing run instead of starting a new one. Absent
  // for every normal invocation, so behavior is unchanged when not rerunning.
  const scopedCaseIds = process.env["EVAL_CASE_IDS"]
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const targetRunId = process.env["EVAL_RUN_ID"]?.trim() || undefined;

  const dataset = await normalizeDataset(config, client, baseUrl);
  const resolved = resolveConfig(config);
  const storedConnector = await client.getConnectorByName(
    config.agent.connector,
    config.projectId,
  );
  const connector = applyConnectorOverrides(
    storedConnector,
    config.agent.overrides,
  );

  console.log("");
  console.log(bold("  evalSuite.run"));
  console.log(dim(`  dataset: ${dataset.name}`));
  console.log(dim(`  connector: ${connector.name}`));
  if (config.agent.overrides) {
    console.log(dim("  connector config: evaluation overrides applied"));
  }
  console.log(dim(`  benchmark: ${config.benchmark ?? "custom"}`));
  console.log("");

  const datasetId =
    dataset.sourceDatasetId ??
    (await client.findOrCreateDataset(
      dataset.name,
      "Created by evalSuite.run",
      config.projectId,
      config.benchmark ? "benchmark" : "manual",
      config.benchmark ? { benchmarkId: config.benchmark } : undefined,
    ));

  const allExampleIds =
    dataset.reuseExampleIds ??
    (await client.uploadExamples(
      datasetId,
      dataset.rows.map((row) => ({
        input: row.input,
        output: row.output,
        groundTruth: row.groundTruth ?? row.goldenOutput ?? "",
        context: row.context,
        helpers: row.helpers,
        expectedTools: row.expectedTools,
        metadata: row.metadata,
      })),
    ));

  const scopedIndexes =
    scopedCaseIds && scopedCaseIds.length > 0
      ? allExampleIds
          .map((id, index) => ({ id, index }))
          .filter((entry) => scopedCaseIds.includes(entry.id))
          .map((entry) => entry.index)
      : allExampleIds.map((_, index) => index);
  if (scopedCaseIds && scopedCaseIds.length > 0 && scopedIndexes.length === 0) {
    throw new Error(
      `[evalSuite.run] EVAL_CASE_IDS matched none of this run's examples: ${scopedCaseIds.join(", ")}`,
    );
  }
  const exampleIds = scopedIndexes.map((index) => allExampleIds[index]!);
  const rows = scopedIndexes.map((index) => dataset.rows[index]!);

  const runId = targetRunId
    ? targetRunId
    : config.benchmark
      ? await client.startBenchmarkRun({
          datasetId,
          agentVersion: config.agent.version ?? connector.name,
          agentUrl: config.agent.connector,
          metrics: resolved.legacyMetrics,
          ...(config.profile ? { profileId: config.profile } : {}),
          metricPacks: resolved.metricPacks,
          benchmarkMeta: benchmarkMeta(config, dataset)!,
          ...(config.sourceCommand
            ? { sourceCommand: config.sourceCommand }
            : {}),
        })
      : await client.startRun({
          datasetId,
          agentVersion: config.agent.version ?? connector.name,
          agentUrl: config.agent.connector,
          metrics: resolved.legacyMetrics,
          ...(config.profile ? { profileId: config.profile } : {}),
          metricPacks: resolved.metricPacks,
          ...(config.sourceCommand
            ? { sourceCommand: config.sourceCommand }
            : {}),
        });

  const results: EvalSuiteRunCaseResult[] = [];
  let completed = 0;
  renderProgress(completed, rows.length, "evaluating cases");
  for (const [index, row] of rows.entries()) {
    const startedAt = Date.now();
    let output: InlineOutput;
    try {
      const execution = await executeConnector(connector, row);
      output = {
        exampleId: exampleIds[index]!,
        generatedOutput: execution.output,
        durationMs: Date.now() - startedAt,
        metadata: {
          ...(row.metadata ?? {}),
          connectorResponse: execution.responseBody,
          connectorSelectedOutput: execution.selectedOutput,
        },
      };
    } catch (error) {
      output = {
        exampleId: exampleIds[index]!,
        generatedOutput: `Error: ${
          error instanceof Error ? error.message : String(error)
        }`,
        durationMs: Date.now() - startedAt,
        metadata: {
          ...(row.metadata ?? {}),
          connectorError:
            error instanceof Error ? error.message : String(error),
        },
      };
    }

    // A single case failing to score (network blip, backend scoring error,
    // a slow SQL comparison on a large benchmark database, ...) must not
    // abort the whole suite — record it as a failed case and keep going.
    try {
      const inline = await client.executeInline(runId, [output]);
      const result = inline.results[0];
      if (result) {
        const metrics: MetricScore[] = result.metrics.map((metric) => ({
          ...metric,
          name:
            metric.name ??
            (metric as unknown as { metric?: string }).metric ??
            "(unknown)",
        }));
        results.push({
          id: row.id ?? `case-${index + 1}`,
          input: row.input,
          generatedOutput: result.generatedOutput,
          groundTruth: result.groundTruth,
          metrics,
          score: result.score,
          passed: result.passed,
          artifacts: result.artifacts,
          ...(output.durationMs ? { durationMs: output.durationMs } : {}),
          ...(result.actualTools ? { actualTools: result.actualTools } : {}),
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log("");
      console.log(
        red(`  case ${index + 1}/${rows.length} failed to score: ${message}`),
      );
      results.push({
        id: row.id ?? `case-${index + 1}`,
        input: row.input,
        generatedOutput: output.generatedOutput,
        groundTruth: row.groundTruth ?? row.goldenOutput ?? "",
        metrics: [],
        score: 0,
        passed: false,
        error: message,
        ...(output.durationMs ? { durationMs: output.durationMs } : {}),
      });
    }
    completed += 1;
    renderProgress(completed, rows.length, "evaluating cases");
  }

  if (config.showCaseDetails) {
    for (const result of results) {
      const icon = result.passed ? green("PASS") : red("FAIL");
      console.log(`${icon} ${result.id}  ${result.score.toFixed(2)}`);
      if (!result.passed) {
        console.log(dim(`  input: ${result.input}`));
        console.log(dim(`  output: ${result.generatedOutput}`));
        console.log(dim(`  expected: ${result.groundTruth}`));
      }
    }
  }

  const metricsTable = summarizeMetrics(results);
  const artifactSummary = summarizeArtifacts(results);

  console.log("");
  console.log(bold("Summary"));
  const passedCount = results.filter((result) => result.passed).length;
  const failedCount = results.length - passedCount;
  const avgScore =
    results.length > 0
      ? results.reduce((sum, result) => sum + result.score, 0) / results.length
      : 0;
  printTable(
    ["Cases", "Passed", "Failed", "Avg Score"],
    [
      [
        String(results.length),
        green(String(passedCount)),
        failedCount > 0 ? red(String(failedCount)) : String(failedCount),
        avgScore >= 0.8
          ? green(avgScore.toFixed(3))
          : avgScore >= 0.5
            ? yellow(avgScore.toFixed(3))
            : red(avgScore.toFixed(3)),
      ],
    ],
  );

  console.log("");
  console.log(bold("Metrics"));
  printTable(
    ["Metric", "Category", "Avg Score", "Pass Rate"],
    metricsTable.map((metric) => [
      metric.metric,
      metric.category,
      metric.avgScore >= 0.8
        ? green(metric.avgScore.toFixed(3))
        : metric.avgScore >= 0.5
          ? yellow(metric.avgScore.toFixed(3))
          : red(metric.avgScore.toFixed(3)),
      formatPercent(metric.passRate),
    ]),
  );

  console.log("");
  console.log(bold("Artifacts"));
  printTable(
    ["Artifact", "Extracted"],
    artifactSummary.map((artifact) => [
      artifact.artifact,
      `${artifact.extracted}/${artifact.total}`,
    ]),
  );
  console.log("");

  return {
    runId,
    datasetId,
    datasetName: dataset.name,
    benchmark: config.benchmark,
    profile: config.profile ?? "default",
    metricPacks: resolved.metricPacks,
    metrics: resolved.metrics,
    extractors: resolved.extractors,
    results,
    summary: {
      total: results.length,
      passed: passedCount,
      failed: failedCount,
      avgScore,
      metricsTable,
      artifactSummary,
    },
  };
}

function applyConnectorOverrides(
  connector: EvalConnector,
  overrides: EvalSuiteAgentConfig["overrides"],
): EvalConnector {
  if (!overrides) return connector;

  return {
    ...connector,
    config: {
      ...connector.config,
      ...(overrides.url !== undefined ? { url: overrides.url } : {}),
      ...(overrides.method !== undefined ? { method: overrides.method } : {}),
      headers: {
        ...connector.config.headers,
        ...(overrides.headers ?? {}),
      },
      ...(overrides.payloadTemplate !== undefined
        ? { payloadTemplate: overrides.payloadTemplate }
        : {}),
      ...(overrides.responsePath !== undefined
        ? { responsePath: overrides.responsePath }
        : {}),
      ...(overrides.timeoutMs !== undefined
        ? { timeoutMs: overrides.timeoutMs }
        : {}),
      ...(overrides.retries !== undefined
        ? { retries: overrides.retries }
        : {}),
    },
  };
}
