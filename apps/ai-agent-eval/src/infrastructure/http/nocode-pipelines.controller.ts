import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import type {
  Dataset,
  DatasetExample,
  DatasetId,
  EvaluationRunId,
  EvaluationMetricsConfig,
  MetricResult,
} from "../../domain/evaluation";
import {
  computeAllMetrics,
  PASS_THRESHOLD,
} from "../../domain/evaluation";
import type { EvalTraceEvidence } from "../../domain/evaluation";
import { sampleExecutionRows } from "../../application/execution-row-sample";
import type {
  EvalConnector,
  EvalConnectorId,
  EvalHttpMethod,
  EvalPipeline,
  EvalPipelineId,
  EvalPipelineNode,
  EvalPipelineNodeExecution,
  EvalPipelineRunRecord,
  PipelineEvaluatorConfig,
} from "../../domain/nocode-pipeline";
import {
  createEvalConnector,
  createEvalPipeline,
} from "../../domain/nocode-pipeline";
import type { GetDatasetUseCase } from "../../application/use-cases/get-dataset.use-case";
import type { StartEvaluationRunUseCase } from "../../application/use-cases/start-evaluation-run.use-case";
import type { ExecuteEvaluationInlineUseCase } from "../../application/use-cases/execute-evaluation-inline.use-case";
import {
  DatasetNotFoundError,
  DatasetQualityGateError,
  EvaluationRunNotFoundError,
} from "../../application/evaluation-errors";
import {
  buildDuckDbFromSQLite,
  type BuildDuckDbFromSQLiteParams,
  importDuckDb,
} from "../duckdb/sqlite-to-duckdb";
import { NoCodePipelineRepository } from "../persistence/nocode-pipeline.repository";
import { executePipelineFileReader } from "../../application/pipeline-file-reader";
import type { AuthVariables } from "./auth.middleware";
import { requireOptionalProjectAccess, requireProjectAccess } from "./project-auth";

type NoCodePipelineUseCases = {
  getDataset: GetDatasetUseCase;
  startEvaluationRun: StartEvaluationRunUseCase;
  executeEvaluationInline: ExecuteEvaluationInlineUseCase;
};

const httpMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);

const connectorConfigSchema = z.object({
  url: z.string().url(),
  method: httpMethodSchema.optional().default("POST"),
  headers: z.record(z.string(), z.string()).optional().default({}),
  payloadTemplate: z.unknown().optional().default({}),
  responsePath: z.string().min(1).nullable().optional(),
  timeoutMs: z.number().int().positive().max(900_000).optional(),
  retries: z.number().int().nonnegative().max(5).optional(),
});

const createConnectorSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1),
  config: connectorConfigSchema,
});

const updateConnectorSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  config: connectorConfigSchema.partial().optional(),
});

const testConnectorSchema = z.object({
  input: z.unknown().optional().default({}),
  context: z.unknown().optional(),
  groundTruth: z.unknown().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

const pipelineNodeTypeSchema = z.enum([
  "trigger",
  "dataset",
  "file_reader",
  "benchmark",
  "loop",
  "code",
  "connector",
  "evaluator",
  "aggregator",
]);

const pipelineNodeSchema = z.object({
  id: z.string().min(1),
  type: pipelineNodeTypeSchema,
  label: z.string().optional(),
  config: z.record(z.string(), z.unknown()).optional().default({}),
  x: z.number().optional(),
  y: z.number().optional(),
});

const pipelineEdgeSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  to: z.string().min(1),
  fromPort: z.enum(["default", "loop", "done"]).optional(),
  toPort: z.enum(["default"]).optional(),
});

const createPipelineSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  nodes: z.array(pipelineNodeSchema).min(1),
  edges: z.array(pipelineEdgeSchema).optional().default([]),
});

const updatePipelineSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  description: z.string().optional(),
  nodes: z.array(pipelineNodeSchema).min(1).optional(),
  edges: z.array(pipelineEdgeSchema).optional(),
});

const runPipelineSchema = z.object({
  datasetId: z.string().min(1).optional(),
  connectorId: z.string().min(1).optional(),
  agentVersion: z.string().min(1).optional(),
  metrics: z
    .object({
      sql: z.array(z.string()).optional(),
      chart: z.array(z.string()).optional(),
      tool: z.array(z.string()).optional(),
      overall: z.array(z.string()).optional(),
      span: z.array(z.string()).optional(),
      trace: z.array(z.string()).optional(),
      session: z.array(z.string()).optional(),
    })
    .optional(),
});

const testPipelineSchema = z.object({
  nodes: z.array(pipelineNodeSchema).min(1),
  edges: z.array(pipelineEdgeSchema).optional().default([]),
  datasetId: z.string().min(1).optional(),
  connectorId: z.string().min(1).optional(),
  targetNodeId: z.string().min(1).optional(),
});

type ConnectorExecutionResult = {
  request: {
    url: string;
    method: EvalHttpMethod;
    headers: Record<string, string>;
    body: unknown;
    timeoutMs: number;
  };
  response: {
    status: number;
    ok: boolean;
    body: unknown;
  };
  output: unknown;
  latencyMs: number;
};

type PipelineNodeTestResult = {
  nodeId: string;
  type: EvalPipelineNode["type"];
  label?: string;
  status: "success" | "error" | "skipped";
  output?: unknown;
  error?: string;
  latencyMs: number;
};

type PipelineInlineOutput = {
  exampleId: string;
  generatedOutput: string;
  groundTruth?: string;
  customMetrics?: Array<{
    name: string;
    score: number;
    passed: boolean;
    detail?: string;
  }>;
  metadata?: Record<string, unknown>;
};

const DEFAULT_METRICS: Partial<EvaluationMetricsConfig> = {
  trace: [
    "bird_execution_accuracy" as never,
    "bird_valid_efficiency_score" as never,
    "bird_soft_f1" as never,
    "bird_success_rate" as never,
  ],
};

// BIRD's default additionally seeds the generic execution_accuracy trace
// metric (on top of its own bird_* metrics) so the SQL extractor it depends
// on for predicted-SQL capture always runs alongside BIRD's bespoke scoring.
const BIRD_DEFAULT_METRICS: Partial<EvaluationMetricsConfig> = {
  ...DEFAULT_METRICS,
  trace: [...(DEFAULT_METRICS.trace ?? []), "execution_accuracy"],
};

// WikiSQL/Spider/Beaver examples resolve to a real, locally executable
// database (sqlite/duckdb/mysql — see resolveDatabasePath and
// resolveMysqlConnection in metric-router.ts), so execution_accuracy is
// meaningful for them exactly like it is for BIRD.
const SQL_EXECUTION_BENCHMARK_METRICS: Partial<EvaluationMetricsConfig> = {
  sql: ["sql_exact_match"],
  trace: ["execution_accuracy"],
};

// Spider2-Lite questions target live cloud warehouses (BigQuery/Snowflake)
// with no local database file to execute against, so only text-based SQL
// comparison is viable — execution_accuracy would just fail with "missing
// datasource path" for every case.
const SQL_TEXT_MATCH_BENCHMARK_METRICS: Partial<EvaluationMetricsConfig> = {
  sql: ["sql_exact_match", "sql_normalized_match"],
};

const SQL_EXECUTION_BENCHMARK_IDS = new Set(["wikisql", "spider", "beaver"]);

/**
 * Picks the metrics config a pipeline should fall back to when neither the
 * request body nor the pipeline's evaluator node configure one explicitly.
 * DEFAULT_METRICS is BIRD-shaped (bird_* trace metrics); without this,
 * every other benchmark silently inherited it too — none of those metric
 * IDs trigger the SQL extractor or resolve against a non-BIRD database, so
 * predicted-vs-golden SQL never populated for anything but BIRD.
 */
function defaultMetricsForBenchmark(
  benchmarkId: string | undefined,
): Partial<EvaluationMetricsConfig> {
  if (benchmarkId === "bird") return BIRD_DEFAULT_METRICS;
  if (benchmarkId && SQL_EXECUTION_BENCHMARK_IDS.has(benchmarkId)) {
    return SQL_EXECUTION_BENCHMARK_METRICS;
  }
  if (benchmarkId === "spider2-lite") return SQL_TEXT_MATCH_BENCHMARK_METRICS;
  return DEFAULT_METRICS;
}

const DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS = 600_000;
const DEFAULT_PIPELINE_CODE_NODE_TIMEOUT_MS = 300_000;

const BIRD_METRIC_NAMES = new Set([
  "bird_execution_accuracy",
  "bird_valid_efficiency_score",
  "bird_soft_f1",
  "bird_success_rate",
]);

type CodeNodeHelpers = {
  existsSync: typeof existsSync;
  fs: {
    copyFile: typeof copyFile;
    mkdir: typeof mkdir;
    readFile: typeof readFile;
    rm: typeof rm;
    writeFile: typeof writeFile;
  };
  path: {
    dirname: typeof dirname;
    join: typeof join;
    resolve: typeof resolve;
  };
  tmpdir: typeof tmpdir;
  outputDir: string;
  buildDuckDbFromSQLite: (
    params: BuildDuckDbFromSQLiteParams,
  ) => ReturnType<typeof buildDuckDbFromSQLite>;
};

const execFileAsync = promisify(execFile);

function findNode(
  pipeline: EvalPipeline,
  type: EvalPipelineNode["type"],
): EvalPipelineNode | undefined {
  return pipeline.nodes.find((node) => node.type === type);
}

function stringConfigValue(
  config: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = config[key];
  return typeof value === "string" && value.trim().length > 0
    ? value
    : undefined;
}

function evaluatorConfig(
  pipeline: EvalPipeline,
  benchmarkId?: string,
): PipelineEvaluatorConfig {
  const node = findNode(pipeline, "evaluator");
  const config = node?.config ?? {};
  return {
    metrics:
      (config["metrics"] as Partial<EvaluationMetricsConfig> | undefined) ??
      defaultMetricsForBenchmark(benchmarkId),
    agentVersion: stringConfigValue(config, "agentVersion"),
  };
}

function codeNodes(pipeline: EvalPipeline): EvalPipelineNode[] {
  return pipeline.nodes.filter((node) => node.type === "code");
}

function pipelineDatasetId(pipeline: EvalPipeline): string | undefined {
  const node = findNode(pipeline, "dataset") ?? findNode(pipeline, "benchmark");
  return node ? stringConfigValue(node.config, "datasetId") : undefined;
}

function triggerNodes(pipeline: EvalPipeline): EvalPipelineNode[] {
  return pipeline.nodes.filter((node) => node.type === "trigger");
}

async function executeCodeNode(
  node: EvalPipelineNode,
  input: unknown,
): Promise<Record<string, unknown>> {
  const language =
    typeof node.config["language"] === "string"
      ? node.config["language"]
      : typeof node.config["mode"] === "string" &&
          node.config["mode"] === "custom_python"
        ? "python"
        : "javascript";

  if (language === "python") {
    return executePythonCodeNode(node, input);
  }

  return executeJavaScriptCodeNode(node, input);
}

async function executeJavaScriptCodeNode(
  node: EvalPipelineNode,
  input: unknown,
): Promise<Record<string, unknown>> {
  const code = typeof node.config["code"] === "string" ? node.config["code"] : "";
  if (code.trim().length === 0) {
    return {};
  }

  const AsyncFunction = Object.getPrototypeOf(async function () {})
    .constructor as {
    new (...args: string[]): (
      input: unknown,
      tools: {
        convertSqliteToDuckDb: typeof buildDuckDbFromSQLite;
      },
    ) => Promise<unknown>;
  };
  const result = await new AsyncFunction("input", "tools", code)(input, {
    convertSqliteToDuckDb: buildDuckDbFromSQLite,
  });

  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { output: result };
  }

  return result as Record<string, unknown>;
}

async function executePythonCodeNode(
  node: EvalPipelineNode,
  input: unknown,
): Promise<Record<string, unknown>> {
  const code = typeof node.config["code"] === "string" ? node.config["code"] : "";
  if (code.trim().length === 0) {
    return {};
  }
  const timeoutMs =
    typeof node.config["timeoutMs"] === "number" && node.config["timeoutMs"] > 0
      ? node.config["timeoutMs"]
      : DEFAULT_PIPELINE_CODE_NODE_TIMEOUT_MS;

  const scriptPath = join(
    tmpdir(),
    `qwery-eval-code-node-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2)}.py`,
  );
  const wrappedCode = [
    "import json",
    "import os",
    "input = json.loads(os.environ.get('QWERY_CODE_INPUT_JSON', '{}'))",
    "output = None",
    code,
    "print(json.dumps(output))",
    "",
  ].join("\n");

  await writeFile(scriptPath, wrappedCode, "utf8");
  try {
    const { stdout } = await execFileAsync("python", [scriptPath], {
      env: {
        ...process.env,
        QWERY_CODE_INPUT_JSON: JSON.stringify(input ?? {}),
      },
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
    });
    const trimmed = stdout.trim();
    const result = trimmed ? JSON.parse(trimmed) : null;
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      return { output: result };
    }
    return result as Record<string, unknown>;
  } finally {
    await rm(scriptPath, { force: true });
  }
}

function resolveBirdSqlitePath(params: {
  rawSqlitePath: string;
  databaseId: string;
}): string {
  const candidates = [
    params.rawSqlitePath,
    ...birdDatasourceRoots().map((root) =>
      resolve(root, "dev_databases", params.databaseId, `${params.databaseId}.sqlite`),
    ),
  ].filter(Boolean);

  return candidates.find((candidate) => existsSync(candidate)) ?? params.rawSqlitePath;
}

function recordsFromValue(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 4) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => recordsFromValue(item, depth + 1));
  }

  const record = objectRecord(value);
  if (!record) return [];

  const nested = ["input", "item", "example", "benchmark", "metadata"]
    .flatMap((key) => recordsFromValue(record[key], depth + 1));
  return [record, ...nested];
}

function firstRecordValue(
  records: Record<string, unknown>[],
  keys: string[],
): unknown {
  for (const record of records) {
    for (const key of keys) {
      if (record[key] !== undefined && record[key] !== null) {
        return record[key];
      }
    }
  }
  return undefined;
}

function birdDatasourceRoots(): string[] {
  const roots = [
    process.env["BIRD_SQLITE_ROOT"],
    process.env["BIRD_DATASET_ROOT"],
    process.env["BIRD_DB_ROOT"],
    process.env["BIRD_DATASOURCE_ROOT"],
    process.env["QWERY_EVAL_BIRD_ROOT"],
    resolve(
      process.cwd(),
      "..",
      "..",
      "..",
      "another-qwery",
      "qwery-core",
      "packages",
      "agent-factory-sdk",
      "evals-regression",
      "data",
      "bird-mini-dev",
      "minidev",
      "MINIDEV",
    ),
    resolve(
      process.cwd(),
      "..",
      "..",
      "..",
      "qwery-core",
      "packages",
      "agent-factory-sdk",
      "evals-regression",
      "data",
      "bird-mini-dev",
      "minidev",
      "MINIDEV",
    ),
  ];

  return Array.from(
    new Set(
      roots.filter((root): root is string => typeof root === "string" && root.length > 0),
    ),
  );
}

async function applyCodeNodes(
  pipeline: EvalPipeline,
  outputsByNodeId: Map<string, unknown>,
): Promise<Record<string, unknown>> {
  const mergedCodeOutput: Record<string, unknown> = {};

  for (const node of testNodeOrder(pipeline.nodes, pipeline.edges)) {
    if (node.type !== "code") continue;
    const output = await executeCodeNode(
      node,
      connectedNodeInput(pipeline.edges, node.id, outputsByNodeId),
    );
    Object.assign(mergedCodeOutput, output);
    outputsByNodeId.set(node.id, output);
  }

  return mergedCodeOutput;
}

function pipelineConnectorId(pipeline: EvalPipeline): string | undefined {
  const node = findNode(pipeline, "connector");
  return node ? stringConfigValue(node.config, "connectorId") : undefined;
}

function nodeConnectorId(nodes: EvalPipelineNode[]): string | undefined {
  const node = nodes.find((item) => item.type === "connector");
  return node ? stringConfigValue(node.config, "connectorId") : undefined;
}

function mergeConnectorWithNodeConfig(
  connector: EvalConnector,
  nodeConfig: Record<string, unknown> | undefined,
): EvalConnector {
  const config = nodeConfig ?? {};
  const headers =
    config["headers"] && typeof config["headers"] === "object" &&
    !Array.isArray(config["headers"])
      ? (config["headers"] as Record<string, string>)
      : undefined;
  const timeoutMs =
    typeof config["timeoutMs"] === "number" && Number.isFinite(config["timeoutMs"])
      ? config["timeoutMs"]
      : undefined;
  const effectiveTimeoutMs = Math.max(
    timeoutMs ?? connector.config.timeoutMs,
    DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS,
  );
  const retries =
    typeof config["retries"] === "number" && Number.isFinite(config["retries"])
      ? config["retries"]
      : undefined;
  const responsePath =
    typeof config["responsePath"] === "string"
      ? config["responsePath"]
      : config["responsePath"] === null
        ? null
        : undefined;

  return {
    ...connector,
    config: {
      ...connector.config,
      ...(typeof config["url"] === "string" ? { url: config["url"] } : {}),
      ...(typeof config["method"] === "string"
        ? { method: config["method"] as EvalConnector["config"]["method"] }
        : {}),
      headers: {
        ...connector.config.headers,
        ...(headers ?? {}),
      },
      ...(config["payloadTemplate"] !== undefined
        ? { payloadTemplate: config["payloadTemplate"] }
        : {}),
      ...(responsePath !== undefined ? { responsePath } : {}),
      timeoutMs: effectiveTimeoutMs,
      ...(retries !== undefined ? { retries } : {}),
    },
  };
}

function parseInput(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return { question: input, value: input };
  }
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined && value !== null);
}

function existingDuckDbPath(value: unknown): string | undefined {
  return typeof value === "string" && existsSync(value) ? value : undefined;
}

function sanitizeDatasourceMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const next = { ...(metadata ?? {}) };
  if (next["duckdbPath"] !== undefined && !existingDuckDbPath(next["duckdbPath"])) {
    delete next["duckdbPath"];
  }
  return next;
}

function datasourceFieldsFromMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const sanitized = sanitizeDatasourceMetadata(metadata);
  const keys = [
    "datasourcePath",
    "datasourceRoot",
    "sqlitePath",
    "duckdbPath",
    "databaseDescriptionPath",
    "datasourceId",
    "datasourceName",
    "datasourceKind",
    "datasourceDriver",
    "datasourceProvider",
  ];
  const fields = Object.fromEntries(
    keys
      .filter((key) => sanitized[key] !== undefined && sanitized[key] !== null)
      .map((key) => [key, sanitized[key]]),
  );
  return fields;
}

function datasetNodeInfo(dataset: Dataset): {
  id: Dataset["id"];
  name: string;
  projectId: string;
  sourceMetadata: Record<string, unknown>;
} & Record<string, unknown> {
  const sourceMetadata = sanitizeDatasourceMetadata(dataset.sourceMetadata);
  return {
    id: dataset.id,
    name: dataset.name,
    projectId: dataset.projectId,
    sourceMetadata,
    ...datasourceFieldsFromMetadata(sourceMetadata),
  };
}

function datasetExampleStableKey(example: DatasetExample): string {
  const caseId = example.metadata?.["caseId"];
  if (typeof caseId === "string" && caseId.trim().length > 0) {
    return `case:${caseId}`;
  }
  return `id:${example.id}`;
}

function uniqueDatasetExamples(examples: DatasetExample[]): DatasetExample[] {
  return Array.from(
    new Map(examples.map((example) => [datasetExampleStableKey(example), example])).values(),
  );
}

function normalizeNodeInput(value: unknown): unknown {
  const record = objectRecord(value);
  if (!record) return value;

  const item = objectRecord(record["item"]);
  const example = objectRecord(record["example"]);
  const source = item ?? example ?? record;
  const sourceMetadata = objectRecord(source["metadata"]);
  const recordMetadata = objectRecord(record["metadata"]);
  const metadata = sanitizeDatasourceMetadata(sourceMetadata ?? recordMetadata);
  const sourceBenchmark = objectRecord(source["benchmark"]);
  const recordBenchmark = objectRecord(record["benchmark"]);
  const benchmark = sourceBenchmark ?? recordBenchmark;

  const databaseId = firstDefined(
    benchmark?.["databaseId"],
    benchmark?.["id"],
    metadata?.["birdDbId"],
    metadata?.["spiderDbId"],
    metadata?.["beaverDbId"],
    metadata?.["databaseId"],
    record["databaseId"],
    source["databaseId"],
  );
  const question = firstDefined(
    benchmark?.["question"],
    metadata?.["birdQuestion"],
    metadata?.["spiderQuestion"],
    source["question"],
    source["input"],
    record["question"],
  );
  const groundTruth = firstDefined(
    source["groundTruth"],
    source["goldenOutput"],
    benchmark?.["goldenSql"],
    benchmark?.["groundTruth"],
    metadata?.["birdGroundTruthSql"],
    metadata?.["birdGoldenSql"],
    metadata?.["spiderGroundTruthSql"],
    record["groundTruth"],
  );
  const sqlitePath = firstDefined(
    benchmark?.["sqlitePath"],
    benchmark?.["datasourcePath"],
    metadata?.["sqlitePath"],
    metadata?.["datasourcePath"],
    source["sqlitePath"],
    source["datasourcePath"],
    record["sqlitePath"],
    record["datasourcePath"],
  );
  const duckdbPath = firstDefined(
    benchmark?.["duckdbPath"],
    metadata?.["duckdbPath"],
    source["duckdbPath"],
    record["duckdbPath"],
  );
  const datasourcePath = firstDefined(
    benchmark?.["datasourcePath"],
    metadata?.["datasourcePath"],
    source["datasourcePath"],
    record["datasourcePath"],
    duckdbPath,
    sqlitePath,
  );
  const evidence = firstDefined(
    benchmark?.["evidence"],
    metadata?.["birdEvidence"],
    metadata?.["evidence"],
    source["evidence"],
    record["evidence"],
  );
  const difficulty = firstDefined(
    benchmark?.["difficulty"],
    metadata?.["birdDifficulty"],
    metadata?.["difficulty"],
    source["difficulty"],
    record["difficulty"],
  );
  const databaseDescriptionPath = firstDefined(
    benchmark?.["databaseDescriptionPath"],
    metadata?.["databaseDescriptionPath"],
    source["databaseDescriptionPath"],
    record["databaseDescriptionPath"],
  );

  return {
    ...record,
    ...(item ? { item } : {}),
    ...(example ? { example } : {}),
    ...(metadata ? { metadata } : {}),
    ...(benchmark ? { benchmark } : {}),
    ...(source["id"] !== undefined ? { id: source["id"] } : {}),
    ...(question !== undefined ? { question } : {}),
    ...(groundTruth !== undefined ? { groundTruth } : {}),
    ...(databaseId !== undefined ? { databaseId } : {}),
    ...(sqlitePath !== undefined ? { sqlitePath } : {}),
    ...(duckdbPath !== undefined ? { duckdbPath } : {}),
    ...(datasourcePath !== undefined ? { datasourcePath } : {}),
    ...(evidence !== undefined ? { evidence } : {}),
    ...(difficulty !== undefined ? { difficulty } : {}),
    ...(databaseDescriptionPath !== undefined ? { databaseDescriptionPath } : {}),
  };
}

function benchmarkOutputForExample(params: {
  dataset: { id: string; name: string; projectId: string } & Record<string, unknown>;
  example: {
    id: string;
    input: string;
    goldenOutput: string;
    metadata: Record<string, unknown>;
  };
  includeDataset?: boolean;
}) {
  const datasetSourceMetadata = objectRecord(params.dataset["sourceMetadata"]);
  const metadata = sanitizeDatasourceMetadata({
    ...sanitizeDatasourceMetadata(datasetSourceMetadata),
    ...params.example.metadata,
  });
  const context = templateContext({
    input: parseInput(params.example.input),
    rawInput: params.example.input,
    groundTruth: params.example.goldenOutput,
    metadata,
    exampleId: params.example.id,
  }) as Record<string, unknown>;

  const item = {
    id: params.example.id,
    input: params.example.input,
    groundTruth: params.example.goldenOutput,
    metadata,
    benchmark: context["benchmark"],
    ...datasourceFieldsFromMetadata(metadata),
  };

  return params.includeDataset
    ? {
        dataset: params.dataset,
        example: item,
        benchmark: context["benchmark"],
      }
    : item;
}

function summarizeLoopResult(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const item =
    record["item"] && typeof record["item"] === "object"
      ? (record["item"] as Record<string, unknown>)
      : undefined;
  return {
    ...(record["caseId"] ? { caseId: record["caseId"] } : {}),
    ...(record["passed"] !== undefined ? { passed: record["passed"] } : {}),
    ...(record["score"] !== undefined ? { score: record["score"] } : {}),
    ...(record["generatedOutput"] !== undefined
      ? { generatedOutput: record["generatedOutput"] }
      : {}),
    ...(item?.["id"] ? { caseId: item["id"] } : {}),
    ...(item?.["input"] ? { input: item["input"] } : {}),
  };
}

function testNodeOrder(
  nodes: EvalPipelineNode[],
  edges: Array<{ from: string; to: string }>,
  targetNodeId?: string,
): EvalPipelineNode[] {
  if (edges.length === 0) {
    const ordered = targetNodeId
      ? nodes.slice(0, nodes.findIndex((node) => node.id === targetNodeId) + 1)
      : nodes;
    return ordered.length > 0 ? ordered : nodes;
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge.from]);
  }

  const visited = new Set<string>();
  const order: EvalPipelineNode[] = [];
  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    for (const previous of incoming.get(nodeId) ?? []) {
      visit(previous);
    }
    const node = nodeById.get(nodeId);
    if (node) order.push(node);
  };

  if (targetNodeId) {
    visit(targetNodeId);
    return order;
  }

  for (const node of nodes) {
    visit(node.id);
  }
  return order;
}

function triggerNodeOrder(
  nodes: EvalPipelineNode[],
  edges: Array<{ from: string; to: string }>,
): EvalPipelineNode[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  const reachable = new Set<string>();
  const walk = (nodeId: string) => {
    if (reachable.has(nodeId)) return;
    reachable.add(nodeId);
    for (const next of outgoing.get(nodeId) ?? []) {
      walk(next);
    }
  };

  for (const node of nodes) {
    if (node.type === "trigger") walk(node.id);
  }

  if (reachable.size === 0) return [];
  return testNodeOrder(
    nodes.filter((node) => reachable.has(node.id)),
    edges.filter((edge) => reachable.has(edge.from) && reachable.has(edge.to)),
  ).filter((node) => nodeById.has(node.id));
}

function reachableFromPort(
  startNodeId: string,
  fromPort: "loop" | "done",
  edges: Array<{ from: string; to: string; fromPort?: string }>,
): Set<string> {
  const outgoing = new Map<string, Array<{ to: string; fromPort?: string }>>();
  for (const edge of edges) {
    outgoing.set(edge.from, [
      ...(outgoing.get(edge.from) ?? []),
      { to: edge.to, fromPort: edge.fromPort },
    ]);
  }

  const visited = new Set<string>();
  const walk = (nodeId: string) => {
    for (const edge of outgoing.get(nodeId) ?? []) {
      if (nodeId === startNodeId && edge.fromPort !== fromPort) continue;
      if (edge.to === startNodeId || visited.has(edge.to)) continue;
      visited.add(edge.to);
      walk(edge.to);
    }
  };
  walk(startNodeId);
  return visited;
}

function edgeOutputKey(edge: { from: string; fromPort?: string }): string {
  return edge.fromPort && edge.fromPort !== "default"
    ? `${edge.from}:${edge.fromPort}`
    : edge.from;
}

function incomingOutputKeys(
  edges: Array<{ from: string; to: string; fromPort?: string }>,
  nodeId: string,
): string[] {
  return edges.filter((edge) => edge.to === nodeId).map(edgeOutputKey);
}

function connectedInputContext(
  edges: Array<{ from: string; to: string; fromPort?: string }>,
  nodeId: string,
  outputsByNodeId: Map<string, unknown>,
): Record<string, unknown> {
  const inputs = incomingOutputKeys(edges, nodeId)
    .map((key) => outputsByNodeId.get(key))
    .map(normalizeNodeInput)
    .filter((value) => value !== undefined);

  if (inputs.length === 0) return {};
  if (inputs.length === 1) return { input: inputs[0] };
  return { input: inputs[0], inputs };
}

function connectedNodeInput(
  edges: Array<{ from: string; to: string; fromPort?: string }>,
  nodeId: string,
  outputsByNodeId: Map<string, unknown>,
): unknown {
  const inputs = incomingOutputKeys(edges, nodeId)
    .map((key) => outputsByNodeId.get(key))
    .map(normalizeNodeInput)
    .filter((value) => value !== undefined);

  if (inputs.length === 0) return {};
  if (inputs.length === 1) return inputs[0];
  return inputs;
}

function stringArrayConfig(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function completeMetricsConfig(input: unknown): EvaluationMetricsConfig {
  const config = objectRecord(input) ?? {};
  return {
    sql: stringArrayConfig(config["sql"]) as EvaluationMetricsConfig["sql"],
    chart: stringArrayConfig(config["chart"]) as EvaluationMetricsConfig["chart"],
    tool: stringArrayConfig(config["tool"]) as EvaluationMetricsConfig["tool"],
    overall: stringArrayConfig(config["overall"]) as EvaluationMetricsConfig["overall"],
    span: stringArrayConfig(config["span"]) as EvaluationMetricsConfig["span"],
    trace: stringArrayConfig(config["trace"]) as EvaluationMetricsConfig["trace"],
    session: stringArrayConfig(config["session"]) as EvaluationMetricsConfig["session"],
  };
}

function defaultCandidateOutput(input: unknown): unknown {
  const record = objectRecord(input);
  if (!record) return input;
  return firstDefined(
    record["predictedSql"],
    record["generatedSql"],
    record["generatedOutput"],
    record["answer"],
    record["output"],
    record["sql"],
    record["query"],
    valueAtPath(record, "results.0.answer"),
    valueAtPath(record, "results.0.output"),
    valueAtPath(record, "result.answer"),
    valueAtPath(record, "result.output"),
    input,
  );
}

function selectedMetricNames(config: EvaluationMetricsConfig): string[] {
  return [
    ...config.sql,
    ...config.chart,
    ...config.tool,
    ...config.overall,
    ...config.span,
    ...config.trace,
    ...config.session,
  ];
}

function metricIsSelected(config: EvaluationMetricsConfig, metricName: string): boolean {
  return selectedMetricNames(config).includes(metricName);
}

function extractSqlCandidate(value: unknown): string {
  if (typeof value === "string") return value;
  const record = objectRecord(value);
  if (!record) return stringifyOutput(value);
  const candidate = firstDefined(
    record["predictedSql"],
    record["generatedSql"],
    record["sql"],
    record["query"],
    record["generatedOutput"],
    record["output"],
    record["answer"],
  );
  return stringifyOutput(candidate);
}

function scalarFingerprint(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value).trim().toLowerCase();
}

function rowFingerprint(row: Record<string, unknown>): string {
  const values = Object.values(row).map(scalarFingerprint).sort();
  return JSON.stringify(values);
}

function tableFingerprint(rows: Array<Record<string, unknown>>): string[] {
  return rows.map(rowFingerprint).sort();
}

function exactResultSetMatch(
  left: Array<Record<string, unknown>>,
  right: Array<Record<string, unknown>>,
): boolean {
  const leftRows = tableFingerprint(left);
  const rightRows = tableFingerprint(right);
  if (leftRows.length !== rightRows.length) return false;
  return leftRows.every((row, index) => row === rightRows[index]);
}

function tableCellCounts(rows: Array<Record<string, unknown>>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const value of Object.values(row)) {
      const key = scalarFingerprint(value);
      if (!key) continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function softTableF1(
  predictedRows: Array<Record<string, unknown>>,
  expectedRows: Array<Record<string, unknown>>,
): number {
  const predicted = tableCellCounts(predictedRows);
  const expected = tableCellCounts(expectedRows);
  const predictedTotal = Array.from(predicted.values()).reduce((sum, value) => sum + value, 0);
  const expectedTotal = Array.from(expected.values()).reduce((sum, value) => sum + value, 0);
  if (predictedTotal === 0 && expectedTotal === 0) return 1;
  if (predictedTotal === 0 || expectedTotal === 0) return 0;

  let overlap = 0;
  for (const [key, expectedCount] of expected.entries()) {
    overlap += Math.min(expectedCount, predicted.get(key) ?? 0);
  }

  const precision = overlap / predictedTotal;
  const recall = overlap / expectedTotal;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

export async function executeSqlForBird(params: {
  sql: string;
  sqlitePath: string;
  databaseId: string;
}): Promise<{ rows: Array<Record<string, unknown>>; durationMs: number; databasePath: string }> {
  const databasePath = resolve(params.sqlitePath);
  if (!databasePath.toLowerCase().endsWith(".duckdb")) {
    const sqlite = await import("bun:sqlite");
    const database = new sqlite.Database(databasePath, { readonly: true });
    const started = performance.now();
    try {
      const rows = database.query(params.sql).all() as Array<Record<string, unknown>>;
      return {
        rows,
        durationMs: Math.max(0, performance.now() - started),
        databasePath,
      };
    } finally {
      database.close();
    }
  }

  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(databasePath);
  const connection = await instance.connect();
  const started = performance.now();
  try {
    const result = await connection.run(params.sql);
    const rows = await result.getRowObjectsJS();
    return {
      rows,
      durationMs: Math.max(0, performance.now() - started),
      databasePath,
    };
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

export function resolveBirdMetricInput(params: {
  candidate: unknown;
  normalizedInput: unknown;
  normalizedCase: unknown;
  expectedOutput: string;
}): {
  predictedSql: string;
  groundTruthSql: string;
  question: string;
  databaseId: string;
  sqlitePath: string;
} {
  const inputRecords = recordsFromValue(params.normalizedInput);
  const caseRecords = recordsFromValue(params.normalizedCase);
  const records = [...inputRecords, ...caseRecords];

  const predictedSql = extractSqlCandidate(params.candidate);
  const groundTruthSql = stringifyOutput(
    firstDefined(
      firstRecordValue(inputRecords, ["groundTruth"]),
      firstRecordValue(caseRecords, ["groundTruth"]),
      firstRecordValue(records, [
        "goldenSql",
        "groundTruth",
        "birdGroundTruthSql",
        "birdGoldenSql",
      ]),
      params.expectedOutput,
    ),
  );
  const question = stringifyOutput(
    firstDefined(
      firstRecordValue(inputRecords, ["question"]),
      firstRecordValue(caseRecords, ["question"]),
      firstRecordValue(records, ["question", "birdQuestion"]),
      "",
    ),
  );
  const databaseId = stringifyOutput(
    firstDefined(
      firstRecordValue(inputRecords, ["databaseId"]),
      firstRecordValue(caseRecords, ["databaseId"]),
      firstRecordValue(records, ["databaseId", "birdDbId", "benchmarkTask", "db_id"]),
      "bird",
    ),
  );
  const rawSqlitePath = stringifyOutput(
    firstDefined(
      firstRecordValue(inputRecords, ["sqlitePath", "datasourcePath"]),
      firstRecordValue(caseRecords, ["sqlitePath", "datasourcePath"]),
      firstRecordValue(records, ["sqlitePath", "datasourcePath"]),
      "",
    ),
  );

  return {
    predictedSql,
    groundTruthSql,
    question,
    databaseId,
    sqlitePath: resolveBirdSqlitePath({ rawSqlitePath, databaseId }),
  };
}

function birdFailureMetrics(
  config: EvaluationMetricsConfig,
  detail: string,
): MetricResult[] {
  return selectedMetricNames(config)
    .filter((metric) => BIRD_METRIC_NAMES.has(metric))
    .map((metric) => ({
      metric: metric as never,
      category: "trace",
      score: 0,
      passed: false,
      detail,
    }));
}

function evaluatorCustomMetrics(value: unknown):
  | Array<{ name: string; score: number; passed: boolean; detail?: string }>
  | undefined {
  const record = objectRecord(value);
  const rawMetrics = Array.isArray(record?.["metrics"]) ? record["metrics"] : [];
  const metrics = rawMetrics.flatMap((metric) => {
    const item = objectRecord(metric);
    if (!item || typeof item["score"] !== "number") return [];
    const name =
      typeof item["metric"] === "string"
        ? item["metric"]
        : typeof item["name"] === "string"
          ? item["name"]
          : "";
    if (!name) return [];
    return [
      {
        name,
        score: Math.max(0, Math.min(1, item["score"])),
        passed:
          typeof item["passed"] === "boolean"
            ? item["passed"]
            : item["score"] >= PASS_THRESHOLD,
        ...(typeof item["detail"] === "string" ? { detail: item["detail"] } : {}),
      },
    ];
  });
  return metrics.length > 0 ? metrics : undefined;
}

function evaluatorScore(value: unknown): { score: number; passed: boolean } | null {
  const record = objectRecord(value);
  if (!record || typeof record["score"] !== "number") return null;
  return {
    score: Math.max(0, Math.min(1, record["score"])),
    passed:
      typeof record["passed"] === "boolean"
        ? record["passed"]
        : record["score"] >= PASS_THRESHOLD,
  };
}

async function computeBirdMetrics(params: {
  config: EvaluationMetricsConfig;
  candidate: unknown;
  normalizedInput: unknown;
  normalizedCase: unknown;
  expectedOutput: string;
}): Promise<{ metrics: MetricResult[]; context: Record<string, unknown> }> {
  const birdInput = resolveBirdMetricInput(params);
  const metrics = selectedMetricNames(params.config).filter((metric) =>
    BIRD_METRIC_NAMES.has(metric),
  );
  if (metrics.length === 0) return { metrics: [], context: birdInput };

  if (!birdInput.predictedSql.trim()) {
    return {
      metrics: birdFailureMetrics(params.config, "Missing predicted SQL."),
      context: birdInput,
    };
  }
  if (!birdInput.groundTruthSql.trim()) {
    return {
      metrics: birdFailureMetrics(params.config, "Missing ground-truth SQL."),
      context: birdInput,
    };
  }
  if (!birdInput.sqlitePath || !existsSync(birdInput.sqlitePath)) {
    return {
      metrics: birdFailureMetrics(
        params.config,
        `Missing BIRD database for ${birdInput.databaseId}.`,
      ),
      context: birdInput,
    };
  }

  try {
    const [predicted, expected] = await Promise.all([
      executeSqlForBird({
        sql: birdInput.predictedSql,
        sqlitePath: birdInput.sqlitePath,
        databaseId: birdInput.databaseId,
      }),
      executeSqlForBird({
        sql: birdInput.groundTruthSql,
        sqlitePath: birdInput.sqlitePath,
        databaseId: birdInput.databaseId,
      }),
    ]);
    const exPassed = exactResultSetMatch(predicted.rows, expected.rows);
    const softF1 = softTableF1(predicted.rows, expected.rows);
    const ves = exPassed
      ? Math.min(
          1,
          Math.sqrt(
            Math.max(1, expected.durationMs) / Math.max(1, predicted.durationMs),
          ),
        )
      : 0;
    const successRate = exPassed ? 1 : 0;
    const detail = `question="${birdInput.question.slice(0, 120)}", db=${birdInput.databaseId}, predictedRows=${predicted.rows.length}, expectedRows=${expected.rows.length}, predictedMs=${predicted.durationMs.toFixed(2)}, expectedMs=${expected.durationMs.toFixed(2)}`;
    const executionRowSample = sampleExecutionRows({
      goldenRows: expected.rows,
      predictedRows: predicted.rows,
    });

    return {
      context: {
        ...birdInput,
        databasePath: predicted.databasePath,
        predictedRows: predicted.rows.length,
        expectedRows: expected.rows.length,
        predictedExecutionMs: predicted.durationMs,
        groundTruthExecutionMs: expected.durationMs,
      },
      metrics: metrics.map((metric) => {
        if (metric === "bird_execution_accuracy") {
          return {
            metric: metric as never,
            category: "trace",
            score: exPassed ? 1 : 0,
            passed: exPassed,
            detail,
            kind: "score",
            value: exPassed,
            unit: "ratio",
            details: { execution: executionRowSample },
          };
        }
        if (metric === "bird_valid_efficiency_score") {
          return {
            metric: metric as never,
            category: "trace",
            score: ves,
            passed: ves >= PASS_THRESHOLD,
            detail,
            kind: "score",
            value: ves,
            unit: "ratio",
          };
        }
        if (metric === "bird_soft_f1") {
          return {
            metric: metric as never,
            category: "trace",
            score: softF1,
            passed: softF1 >= PASS_THRESHOLD,
            detail,
            kind: "score",
            value: softF1,
            unit: "ratio",
          };
        }
        return {
          metric: metric as never,
          category: "trace",
          score: successRate,
          passed: successRate >= PASS_THRESHOLD,
          detail,
          kind: "score",
          value: successRate,
          unit: "ratio",
        };
      }),
    };
  } catch (error) {
    return {
      metrics: birdFailureMetrics(
        params.config,
        error instanceof Error ? error.message : String(error),
      ),
      context: birdInput,
    };
  }
}

async function evaluatePipelineNode(params: {
  node: EvalPipelineNode;
  input: unknown;
  caseInput?: unknown;
  exampleGolden?: string;
}): Promise<Record<string, unknown>> {
  const normalizedInput = normalizeNodeInput(params.input);
  const normalizedCase = normalizeNodeInput(params.caseInput ?? {});
  const context = {
    input: normalizedInput,
    case: normalizedCase,
  };
  const outputPath =
    typeof params.node.config["outputPath"] === "string"
      ? params.node.config["outputPath"]
      : "";
  const groundTruthPath =
    typeof params.node.config["groundTruthPath"] === "string"
      ? params.node.config["groundTruthPath"]
      : "case.groundTruth";
  const candidate = outputPath
    ? valueAtPath(context, outputPath)
    : defaultCandidateOutput(normalizedInput);
  const groundTruth = firstDefined(
    valueAtPath(context, groundTruthPath),
    valueAtPath(context, "input.groundTruth"),
    valueAtPath(context, "case.groundTruth"),
    params.exampleGolden,
    "",
  );
  const generatedOutput = stringifyOutput(candidate);
  const expectedOutput = stringifyOutput(groundTruth);
  const benchmarkId = stringifyOutput(
    firstRecordValue(
      [...recordsFromValue(normalizedInput), ...recordsFromValue(normalizedCase)],
      ["benchmarkId"],
    ) ?? "",
  ) || undefined;
  const metricsConfig = completeMetricsConfig(
    params.node.config["metrics"] ?? defaultMetricsForBenchmark(benchmarkId),
  );
  const birdMetrics = await computeBirdMetrics({
    config: metricsConfig,
    candidate,
    normalizedInput,
    normalizedCase,
    expectedOutput,
  });
  const metrics = computeAllMetrics({
    goldenOutput: expectedOutput,
    agentOutput: generatedOutput,
    config: {
      ...metricsConfig,
      trace: metricsConfig.trace.filter((metric) => !BIRD_METRIC_NAMES.has(metric)),
    },
    trace: {
      finalOutput: generatedOutput,
      expectedOutput,
    },
  }).filter((metric) => !BIRD_METRIC_NAMES.has(metric.metric));
  const allMetrics = [...metrics, ...birdMetrics.metrics];
  const score =
    allMetrics.length > 0
      ? allMetrics.reduce((sum, metric) => sum + metric.score, 0) / allMetrics.length
      : 0;
  const passed = score >= PASS_THRESHOLD;

  return {
    score,
    passed,
    metricCount: allMetrics.length,
    passedMetrics: allMetrics.filter((metric) => metric.passed).length,
    failedMetrics: allMetrics.filter((metric) => !metric.passed).length,
    metrics: allMetrics,
    generatedOutput,
    groundTruth: expectedOutput,
    metricsConfig,
    bird: birdMetrics.context,
    input: normalizedInput,
  };
}

function valueAtPath(source: unknown, path: string): unknown {
  if (!path) return source;
  return path.split(".").reduce<unknown>((value, segment) => {
    if (value === null || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[segment];
  }, source);
}

function stringifyOutput(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const MAX_NODE_OUTPUT_PREVIEW_CHARS = 16_000;
const MAX_STORED_NODE_EXECUTIONS = 1_000;
const MAX_RESULT_PREVIEW_CHARS = 8_000;
const MAX_RESULT_PREVIEWS = 8;

function boundedOutputPreview(
  value: unknown,
  maxChars = MAX_NODE_OUTPUT_PREVIEW_CHARS,
): unknown {
  const serialized = stringifyOutput(value);
  if (serialized.length <= maxChars) return value;
  return {
    truncated: true,
    originalChars: serialized.length,
    preview: serialized.slice(0, maxChars),
  };
}

function pipelineRunForClient(
  run: EvalPipelineRunRecord,
): EvalPipelineRunRecord {
  return {
    ...run,
    nodeExecutions: run.nodeExecutions?.slice(-MAX_STORED_NODE_EXECUTIONS).map(
      (execution) => ({
        ...execution,
        output:
          execution.output === undefined
            ? undefined
            : boundedOutputPreview(execution.output),
      }),
    ),
  };
}

function templateContext(params: {
  input: unknown;
  rawInput?: string;
  context?: unknown;
  groundTruth?: unknown;
  metadata?: Record<string, unknown>;
  exampleId?: string;
}) {
  const metadata = sanitizeDatasourceMetadata(params.metadata);
  return {
    input: params.input,
    rawInput: params.rawInput ?? stringifyOutput(params.input),
    context: params.context,
    groundTruth: params.groundTruth,
    metadata,
    benchmark: {
      id: metadata["benchmarkId"],
      name: metadata["benchmarkName"],
      split: metadata["benchmarkSplit"],
      task: metadata["benchmarkTask"],
      databaseId: metadata["birdDbId"],
      datasourcePath: metadata["datasourcePath"] ?? metadata["sqlitePath"],
      datasourceRoot: metadata["datasourceRoot"],
      sqlitePath: metadata["sqlitePath"] ?? metadata["datasourcePath"],
      duckdbPath: metadata["duckdbPath"],
      databaseDescriptionPath: metadata["databaseDescriptionPath"],
      question: metadata["birdQuestion"],
      evidence: metadata["birdEvidence"],
      difficulty: metadata["birdDifficulty"],
      goldenSql: metadata["birdGoldenSql"] ?? metadata["birdGroundTruthSql"],
    },
    example: {
      id: params.exampleId,
    },
  };
}

function templateVariables(template: unknown): string[] {
  if (typeof template === "string") {
    return Array.from(template.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g))
      .map((match) => match[1]?.trim())
      .filter((item): item is string => Boolean(item));
  }
  if (Array.isArray(template)) {
    return template.flatMap((item) => templateVariables(item));
  }
  if (template && typeof template === "object") {
    return Object.values(template as Record<string, unknown>).flatMap((value) =>
      templateVariables(value),
    );
  }
  return [];
}

function templateRoot(variable: string): string {
  return variable.split(/[.[\s]/)[0] ?? variable;
}

function assertConnectedInputTemplate(template: unknown): void {
  const invalid = Array.from(
    new Set(
      templateVariables(template).filter(
        (variable) => !["input", "inputs"].includes(templateRoot(variable)),
      ),
    ),
  );
  if (invalid.length > 0) {
    throw new Error(
      `Connector payload templates can only reference connected input fields. Invalid variables: ${invalid
        .map((variable) => `{{${variable}}}`)
        .join(", ")}`,
    );
  }
}

function assertConnectorHasConnectedInput(
  template: unknown,
  context: Record<string, unknown>,
): void {
  if (
    templateVariables(template).length > 0 &&
    !("input" in context) &&
    !("inputs" in context)
  ) {
    throw new Error(
      "Connector payload uses input variables but no previous node output is connected.",
    );
  }
}

function renderTemplate(template: unknown, context: Record<string, unknown>): unknown {
  if (typeof template === "string") {
    const exact = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(template);
    if (exact) return valueAtPath(context, exact[1]!.trim());
    return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, key) =>
      stringifyOutput(valueAtPath(context, String(key).trim())),
    );
  }

  if (Array.isArray(template)) {
    return template.map((item) => renderTemplate(item, context));
  }

  if (template && typeof template === "object") {
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([key, value]) => [
        key,
        renderTemplate(value, context),
      ]),
    );
  }

  return template;
}

function maskHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      /authorization|api-key|token|secret|cookie/i.test(key) ? "***" : value,
    ]),
  );
}

async function executeWithRetry(
  connector: EvalConnector,
  context: Record<string, unknown>,
  abortSignal?: AbortSignal,
  options?: { restrictToConnectedInput?: boolean },
): Promise<ConnectorExecutionResult> {
  if (options?.restrictToConnectedInput) {
    assertConnectedInputTemplate(connector.config.payloadTemplate);
    assertConnectorHasConnectedInput(connector.config.payloadTemplate, context);
  }
  const body = renderTemplate(connector.config.payloadTemplate, context);
  const requestInit: RequestInit = {
    method: connector.config.method,
    headers: {
      "Content-Type": "application/json",
      ...connector.config.headers,
    },
  };

  if (connector.config.method !== "GET") {
    requestInit.body = JSON.stringify(body ?? {});
  }

  const timeoutMs = Math.max(
    connector.config.timeoutMs,
    DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS,
  );
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= connector.config.retries; attempt++) {
    if (abortSignal?.aborted) {
      throw new Error("Pipeline execution stopped");
    }
    const started = Date.now();
    let timedOut = false;
    const controller = new AbortController();
    const abortHandler = () => controller.abort();
    abortSignal?.addEventListener("abort", abortHandler, { once: true });
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(connector.config.url, {
        ...requestInit,
        signal: controller.signal,
      });
      const text = await response.text();
      let responseBody: unknown = text;
      try {
        responseBody = text ? JSON.parse(text) : null;
      } catch {
        responseBody = text;
      }

      if (!response.ok) {
        throw new Error(`Connector HTTP ${response.status}: ${text}`);
      }

      const output = connector.config.responsePath
        ? valueAtPath(responseBody, connector.config.responsePath)
        : responseBody;

      return {
        request: {
          url: connector.config.url,
          method: connector.config.method,
          headers: maskHeaders(connector.config.headers),
          body,
          timeoutMs,
        },
        response: {
          status: response.status,
          ok: response.ok,
          body: responseBody,
        },
        output,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      const baseError = err instanceof Error ? err : new Error(String(err));
      const elapsedMs = Date.now() - started;
      const attemptText =
        connector.config.retries > 0
          ? `attempt ${attempt + 1}/${connector.config.retries + 1}`
          : "attempt 1/1";
      const message =
        timedOut || baseError.name === "AbortError"
          ? [
              `Connector request timed out after ${timeoutMs}ms`,
              `${connector.config.method} ${connector.config.url}`,
              attemptText,
              `elapsed ${elapsedMs}ms`,
              "Increase the connector timeout if the qwery server finishes successfully after this.",
            ].join(" - ")
          : [
              "Connector request failed",
              `${connector.config.method} ${connector.config.url}`,
              attemptText,
              `elapsed ${elapsedMs}ms`,
              baseError.name,
              baseError.message,
            ]
              .filter(Boolean)
              .join(" - ");
      lastError = new Error(message);
      if (abortSignal?.aborted) {
        throw new Error("Pipeline execution stopped");
      }
      if (attempt >= connector.config.retries) break;
    } finally {
      clearTimeout(timeout);
      abortSignal?.removeEventListener("abort", abortHandler);
    }
  }

  throw lastError ?? new Error("Connector call failed");
}

function traceForConnectorCall(params: {
  connector: EvalConnector;
  result?: ConnectorExecutionResult;
  error?: Error;
}): EvalTraceEvidence {
  const now = new Date().toISOString();
  return {
    finalOutput: stringifyOutput(params.result?.output),
    failureMode: params.error ? "connector_error" : "none",
    totalLatencyMs: params.result?.latencyMs ?? 0,
    spans: [
      {
        name: `connector:${params.connector.name}`,
        component: "code",
        toolName: "http_connector",
        input: stringifyOutput(params.result?.request ?? {
          url: params.connector.config.url,
          method: params.connector.config.method,
        }),
        output: stringifyOutput(params.result?.response ?? null),
        startedAt: now,
        endedAt: now,
        latencyMs: params.result?.latencyMs ?? 0,
        error: params.error?.message,
        metadata: {
          connectorId: params.connector.id,
          responsePath: params.connector.config.responsePath,
        },
      },
    ],
  };
}

function httpError(err: unknown): { status: 400 | 404 | 422 | 500; error: string } {
  if (err instanceof DatasetNotFoundError) {
    return { status: 404, error: err.message };
  }
  if (err instanceof EvaluationRunNotFoundError) {
    return { status: 404, error: err.message };
  }
  if (err instanceof DatasetQualityGateError) {
    return { status: 422, error: err.message };
  }
  return {
    status: 500,
    error: err instanceof Error ? err.message : "Internal error",
  };
}

export function createNoCodePipelineRoutes(
  useCases: NoCodePipelineUseCases,
  repository: NoCodePipelineRepository,
) {
  const app = new Hono<{ Variables: AuthVariables }>();

  async function getAuthorizedPipeline(c: any, pipelineId: EvalPipelineId) {
    const pipeline = await repository.findPipelineById(pipelineId);
    if (!pipeline) return null;
    requireProjectAccess(c, pipeline.projectId);
    return pipeline;
  }

  async function authorizeConnector(c: any, connector: EvalConnector) {
    requireProjectAccess(c, connector.projectId);
  }

  async function getAuthorizedPipelineRun(c: any, runId: string) {
    const run = await repository.findPipelineRunById(runId);
    if (!run) return null;
    const pipeline = await getAuthorizedPipeline(c, run.pipelineId);
    if (!pipeline) return null;
    return run;
  }

  app.get("/connectors", async (c) => {
    const projectId = c.req.query("projectId");
    requireOptionalProjectAccess(c, projectId);
    const connectors = await repository.listConnectors(projectId);
    return c.json({ connectors });
  });

  app.post(
    "/connectors",
    zValidator("json", createConnectorSchema),
    async (c) => {
      const body = c.req.valid("json");
      requireProjectAccess(c, body.projectId ?? "default");
      const connector = createEvalConnector(body);
      await repository.saveConnector(connector);
      return c.json(connector, 201);
    },
  );

  app.get("/connectors/:connectorId", async (c) => {
    const connector = await repository.findConnectorById(
      c.req.param("connectorId") as EvalConnectorId,
    );
    if (!connector) return c.json({ error: "Connector not found" }, 404);
    await authorizeConnector(c, connector);
    return c.json(connector);
  });

  app.patch(
    "/connectors/:connectorId",
    zValidator("json", updateConnectorSchema),
    async (c) => {
      const connector = await repository.findConnectorById(
        c.req.param("connectorId") as EvalConnectorId,
      );
      if (!connector) return c.json({ error: "Connector not found" }, 404);
      await authorizeConnector(c, connector);

      const body = c.req.valid("json");
      if (body.projectId) requireProjectAccess(c, body.projectId);
      const updated: EvalConnector = {
        ...connector,
        projectId: body.projectId ?? connector.projectId,
        name: body.name ?? connector.name,
        config: {
          ...connector.config,
          ...(body.config ?? {}),
        },
        updatedAt: new Date(),
      };
      await repository.saveConnector(updated);
      return c.json(updated);
    },
  );

  app.post(
    "/connectors/:connectorId/test",
    zValidator("json", testConnectorSchema),
    async (c) => {
      const connector = await repository.findConnectorById(
        c.req.param("connectorId") as EvalConnectorId,
      );
      if (!connector) return c.json({ error: "Connector not found" }, 404);
      await authorizeConnector(c, connector);

      const body = c.req.valid("json");
      try {
        const result = await executeWithRetry(
          connector,
          templateContext({
            input: body.input,
            context: body.context,
            groundTruth: body.groundTruth,
            metadata: body.metadata,
          }),
        );
        return c.json({
          output: result.output,
          latencyMs: result.latencyMs,
          request: result.request,
          response: result.response,
        });
      } catch (err) {
        return c.json(
          {
            error: err instanceof Error ? err.message : "Connector test failed",
          },
          502,
        );
      }
    },
  );

  app.get("/pipelines", async (c) => {
    const projectId = c.req.query("projectId");
    requireOptionalProjectAccess(c, projectId);
    const pipelines = await repository.listPipelines(projectId);
    return c.json({ pipelines });
  });

  app.get("/pipeline-runs", async (c) => {
    const pipelineId = c.req.query("pipelineId") as EvalPipelineId | undefined;
    if (pipelineId) {
      const pipeline = await getAuthorizedPipeline(c, pipelineId);
      if (!pipeline) return c.json({ error: "Pipeline not found" }, 404);
    }
    const runs = await repository.listPipelineRuns(pipelineId);
    return c.json({ runs });
  });

  app.get("/pipeline-runs/:runId", async (c) => {
    const run = await getAuthorizedPipelineRun(c, c.req.param("runId"));
    if (!run) return c.json({ error: "Pipeline run not found" }, 404);
    return c.json({ run: pipelineRunForClient(run) });
  });

  app.post(
    "/pipelines",
    zValidator("json", createPipelineSchema),
    async (c) => {
      const body = c.req.valid("json");
      requireProjectAccess(c, body.projectId ?? "default");
      const pipeline = createEvalPipeline(body);
      await repository.savePipeline(pipeline);
      return c.json(pipeline, 201);
    },
  );

  app.get("/pipelines/:pipelineId", async (c) => {
    const pipeline = await getAuthorizedPipeline(
      c,
      c.req.param("pipelineId") as EvalPipelineId,
    );
    if (!pipeline) return c.json({ error: "Pipeline not found" }, 404);
    const runs = await repository.listPipelineRuns(pipeline.id);
    return c.json({ pipeline, runs });
  });

  app.patch(
    "/pipelines/:pipelineId",
    zValidator("json", updatePipelineSchema),
    async (c) => {
      const pipeline = await getAuthorizedPipeline(
        c,
        c.req.param("pipelineId") as EvalPipelineId,
      );
      if (!pipeline) return c.json({ error: "Pipeline not found" }, 404);

      const body = c.req.valid("json");
      if (body.projectId) requireProjectAccess(c, body.projectId);
      const updated: EvalPipeline = {
        ...pipeline,
        projectId: body.projectId ?? pipeline.projectId,
        name: body.name ?? pipeline.name,
        description: body.description ?? pipeline.description,
        nodes: body.nodes ?? pipeline.nodes,
        edges: body.edges ?? pipeline.edges,
        updatedAt: new Date(),
      };
      await repository.savePipeline(updated);
      return c.json(updated);
    },
  );

  app.post(
    "/pipelines/test",
    zValidator("json", testPipelineSchema),
    async (c) => {
      const body = c.req.valid("json");
      const abortSignal = c.req.raw.signal;
      const orderedNodes = testNodeOrder(
        body.nodes,
        body.edges,
        body.targetNodeId,
      );
      const results: PipelineNodeTestResult[] = [];
      const context: Record<string, unknown> = {};
      const outputsByNodeId = new Map<string, unknown>();
      let failed = false;

      for (const node of orderedNodes) {
        const started = Date.now();
        if (failed) {
          results.push({
            nodeId: node.id,
            type: node.type,
            label: node.label,
            status: "skipped",
            latencyMs: 0,
          });
          continue;
        }

        try {
          if (abortSignal.aborted) {
            throw new Error("Pipeline test stopped");
          }

          if (node.type === "dataset" || node.type === "benchmark") {
            const datasetId =
              body.datasetId ?? stringConfigValue(node.config, "datasetId");
            if (!datasetId) {
              throw new Error("Dataset or benchmark node has no datasetId.");
            }
            const { dataset, examples: loadedExamples } = await useCases.getDataset.execute(
              datasetId as DatasetId,
            );
            requireProjectAccess(c, dataset.projectId);
            const examples = uniqueDatasetExamples(loadedExamples);
            const example = examples[0];
            if (!example) {
              throw new Error("Dataset has no examples to test.");
            }
            const input = parseInput(example.input);
            const datasetInfo = datasetNodeInfo(dataset);
            Object.assign(
              context,
              templateContext({
                input,
                rawInput: example.input,
                context: example.context,
                groundTruth: example.goldenOutput,
                metadata: {
                  ...datasetInfo.sourceMetadata,
                  ...example.metadata,
                },
                exampleId: example.id,
              }),
            );
            const output = {
              dataset: datasetInfo,
              example: benchmarkOutputForExample({
                dataset: datasetInfo,
                example,
              }),
              benchmark: context["benchmark"],
              cases: examples.map((item) =>
                benchmarkOutputForExample({
                  dataset: datasetInfo,
                  example: item,
                }),
              ),
            };
            outputsByNodeId.set(node.id, output);
            results.push({
              nodeId: node.id,
              type: node.type,
              label: node.label,
              status: "success",
              output,
              latencyMs: Date.now() - started,
            });
            continue;
          }

          if (node.type === "file_reader") {
            const output = await executePipelineFileReader(node);
            outputsByNodeId.set(node.id, output);
            results.push({
              nodeId: node.id,
              type: node.type,
              label: node.label,
              status: "success",
              output,
              latencyMs: Date.now() - started,
            });
            continue;
          }

          if (node.type === "loop") {
            const loopInput = connectedNodeInput(
              body.edges,
              node.id,
              outputsByNodeId,
            );
            const itemsPath =
              typeof node.config["itemsPath"] === "string"
                ? node.config["itemsPath"]
                : "input.cases";
            const rawItems = valueAtPath({ input: loopInput }, itemsPath);
            if (!Array.isArray(rawItems)) {
              throw new Error(
                `Loop items path "${itemsPath}" did not resolve to an array.`,
              );
            }
            const maxItems =
              typeof node.config["maxItems"] === "number"
                ? Math.max(0, Math.floor(node.config["maxItems"]))
                : 0;
            const items = maxItems > 0 ? rawItems.slice(0, maxItems) : rawItems;
            const output = {
              itemsPath,
              total: items.length,
              current: items[0]
                ? {
                    index: 0,
                    total: items.length,
                    item: items[0],
                    previousResults: [],
                  }
                : null,
              preview: items.slice(0, 5),
            };
            outputsByNodeId.set(node.id, output);
            results.push({
              nodeId: node.id,
              type: node.type,
              label: node.label,
              status: "success",
              output,
              latencyMs: Date.now() - started,
            });
            continue;
          }

          if (node.type === "code") {
            const output = await executeCodeNode(
              node,
              connectedNodeInput(body.edges, node.id, outputsByNodeId),
            );
            context["code"] = {
              ...(context["code"] &&
              typeof context["code"] === "object" &&
              !Array.isArray(context["code"])
                ? (context["code"] as Record<string, unknown>)
                : {}),
              ...output,
            };
            outputsByNodeId.set(node.id, output);
            results.push({
              nodeId: node.id,
              type: node.type,
              label: node.label,
              status: "success",
              output,
              latencyMs: Date.now() - started,
            });
            continue;
          }

          if (node.type === "connector") {
            const connectorId =
              body.connectorId ??
              stringConfigValue(node.config, "connectorId") ??
              nodeConnectorId(body.nodes);
            if (!connectorId) {
              throw new Error("Connector node has no connectorId.");
            }
            const connector = await repository.findConnectorById(
              connectorId as EvalConnectorId,
            );
            if (!connector) throw new Error("Connector not found.");
            await authorizeConnector(c, connector);
            const effectiveConnector = mergeConnectorWithNodeConfig(
              connector,
              node.config,
            );
            const connectorContext = connectedInputContext(
              body.edges,
              node.id,
              outputsByNodeId,
            );
            const output = await executeWithRetry(
              effectiveConnector,
              connectorContext,
              abortSignal,
              { restrictToConnectedInput: true },
            );
            context["connector"] = output.output;
            outputsByNodeId.set(node.id, output.output);
            results.push({
              nodeId: node.id,
              type: node.type,
              label: node.label,
              status: "success",
              output,
              latencyMs: Date.now() - started,
            });
            continue;
          }

          if (node.type === "evaluator") {
            const output = await evaluatePipelineNode({
              node,
              input: connectedNodeInput(body.edges, node.id, outputsByNodeId),
              caseInput: context,
              exampleGolden: stringifyOutput(context["groundTruth"]),
            });
            outputsByNodeId.set(node.id, output);
            results.push({
              nodeId: node.id,
              type: node.type,
              label: node.label,
              status: "success",
              output,
              latencyMs: Date.now() - started,
            });
            continue;
          }

          const output = {
            completedNodes: results.filter((result) => result.status === "success")
              .length,
            failedNodes: results.filter((result) => result.status === "error")
              .length,
          };
          results.push({
            nodeId: node.id,
            type: node.type,
            label: node.label,
            status: "success",
            output,
            latencyMs: Date.now() - started,
          });
        } catch (err) {
          failed = true;
          results.push({
            nodeId: node.id,
            type: node.type,
            label: node.label,
            status: "error",
            error: err instanceof Error ? err.message : String(err),
            latencyMs: Date.now() - started,
          });
        }
      }

      return c.json({
        results,
        status: results.some((result) => result.status === "error")
          ? "error"
          : "success",
      });
    },
  );

  app.post(
    "/pipelines/:pipelineId/run",
    zValidator("json", runPipelineSchema),
    async (c) => {
      const pipeline = await getAuthorizedPipeline(
        c,
        c.req.param("pipelineId") as EvalPipelineId,
      );
      if (!pipeline) return c.json({ error: "Pipeline not found" }, 404);

      const body = c.req.valid("json");
      const abortSignal = c.req.raw.signal;
      const orderedNodes = triggerNodeOrder(pipeline.nodes, pipeline.edges);
      if (orderedNodes.length === 0) {
        return c.json(
          { error: "Workflow has no Trigger workflow chain to execute." },
          400,
        );
      }
      const workflowEdges = pipeline.edges.filter((edge) =>
        orderedNodes.some((node) => node.id === edge.from) &&
        orderedNodes.some((node) => node.id === edge.to),
      );
      const executionSnapshot: EvalPipeline = {
        ...pipeline,
        nodes: orderedNodes,
        edges: workflowEdges,
      };
      const datasetNode = orderedNodes.find(
        (node) => node.type === "dataset" || node.type === "benchmark",
      );
      const datasetId =
        body.datasetId ??
        (datasetNode ? stringConfigValue(datasetNode.config, "datasetId") : undefined);
      let benchmarkId: string | undefined;
      if (datasetId) {
        const { dataset } = await useCases.getDataset.execute(datasetId as DatasetId);
        requireProjectAccess(c, dataset.projectId);
        benchmarkId = stringConfigValue(dataset.sourceMetadata, "benchmarkId");
      }
      const firstConnectorNode = orderedNodes.find((node) => node.type === "connector");
      const evalConfig = evaluatorConfig(
        {
          ...pipeline,
          nodes: orderedNodes,
          edges: workflowEdges,
        },
        benchmarkId,
      );
      const metrics =
        body.metrics ?? evalConfig.metrics ?? defaultMetricsForBenchmark(benchmarkId);
      const agentVersion =
        body.agentVersion ?? evalConfig.agentVersion ?? `workflow:${pipeline.name}`;

      if (c.req.query("stream") === "1") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            let closed = false;
            const heartbeat = setInterval(() => {
              emit({
                type: "heartbeat",
                at: new Date().toISOString(),
              });
            }, 5_000);
            const closeStream = () => {
              if (closed) return;
              closed = true;
              clearInterval(heartbeat);
              try {
                controller.close();
              } catch {
                // The client may have already closed the stream.
              }
            };
            const emit = (event: Record<string, unknown>) => {
              if (closed) return;
              let payload: string;
              try {
                payload = JSON.stringify(event);
              } catch {
                const safeEvent = {
                  ...event,
                  output: "[Unserializable output]",
                };
                payload = JSON.stringify(safeEvent);
              }
              try {
                controller.enqueue(encoder.encode(`${payload}\n`));
              } catch {
                closed = true;
                clearInterval(heartbeat);
              }
            };

            void (async () => {
              try {
                if (abortSignal.aborted) {
                  emit({ type: "stopped", processed: 0 });
                  closeStream();
                  return;
                }

                const datasetPayload = datasetId
                  ? await useCases.getDataset.execute(datasetId as DatasetId)
                  : null;
                const firstConnectorId =
                  body.connectorId ??
                  (firstConnectorNode
                    ? stringConfigValue(firstConnectorNode.config, "connectorId")
                    : undefined);
                const firstConnector = firstConnectorId
                  ? await repository.findConnectorById(
                      firstConnectorId as EvalConnectorId,
                    )
                  : null;
                if (firstConnectorId && !firstConnector) {
                  emit({ type: "error", error: "Connector not found" });
                  closeStream();
                  return;
                }
                if (firstConnector) {
                  await authorizeConnector(c, firstConnector);
                }

                const run = {
                  id: randomUUID() as EvaluationRunId,
                  datasetId: datasetPayload?.dataset.id ?? "workflow",
                  agentVersion,
                  agentUrl: firstConnector?.config.url ?? "local:workflow",
                  status: "completed",
                  createdAt: new Date(),
                };

                const outputs: PipelineInlineOutput[] = [];
                const nodeExecutions: EvalPipelineNodeExecution[] = [];
                const emitNode = (
                  event: Omit<EvalPipelineNodeExecution, "recordedAt">,
                ) => {
                  const recordedAt = new Date();
                  const clientEvent = {
                    ...event,
                    output:
                      event.output === undefined
                        ? undefined
                        : boundedOutputPreview(event.output),
                  };
                  nodeExecutions.push({ ...clientEvent, recordedAt });
                  if (nodeExecutions.length > MAX_STORED_NODE_EXECUTIONS) {
                    nodeExecutions.shift();
                  }
                  emit({
                    type: "node",
                    ...clientEvent,
                    recordedAt: recordedAt.toISOString(),
                  });
                };
                const datasetExamples = datasetPayload
                  ? uniqueDatasetExamples(datasetPayload.examples)
                  : [];
                const examples = [datasetExamples[0] ?? null];
                const loopBodyNodeIds = new Set<string>();
                for (const node of orderedNodes) {
                  if (node.type !== "loop") continue;
                  for (const id of reachableFromPort(
                    node.id,
                    "loop",
                    workflowEdges,
                  )) {
                    loopBodyNodeIds.add(id);
                  }
                }
                const benchmarkCollectionOutput = datasetPayload
                  ? {
                      dataset: datasetNodeInfo(datasetPayload.dataset),
                      benchmark:
                        datasetExamples.length > 0
                          ? benchmarkOutputForExample({
                              dataset: datasetNodeInfo(datasetPayload.dataset),
                              example: datasetExamples[0]!,
                              includeDataset: true,
                            }).benchmark
                          : {},
                      cases: datasetExamples.map((example) =>
                        benchmarkOutputForExample({
                          dataset: datasetNodeInfo(datasetPayload.dataset),
                          example,
                        }),
                      ),
                    }
                  : null;

                for (const example of examples) {
                  if (abortSignal.aborted) {
                    emit({ type: "stopped", processed: outputs.length });
                    controller.close();
                    return;
                  }

                  const dataset = datasetPayload?.dataset;
                  const input = example ? parseInput(example.input) : {};
                  const context = example
                    ? (templateContext({
                        input,
                        rawInput: example.input,
                        context: example.context,
                        groundTruth: example.goldenOutput,
                        metadata: datasetPayload
                          ? {
                              ...datasetPayload.dataset.sourceMetadata,
                              ...example.metadata,
                            }
                          : example.metadata,
                        exampleId: example.id,
                      }) as Record<string, unknown>)
                    : {};
                  const outputsByNodeId = new Map<string, unknown>();
                  let generatedOutput: unknown = {};
                  let failed = false;

                  const executeNode = async (
                    node: EvalPipelineNode,
                    iteration?: { index: number; total: number; caseId?: string },
                  ): Promise<unknown> => {
                    emitNode({
                      nodeId: node.id,
                      status: "running",
                      ...(iteration ? { iteration } : {}),
                    });

                    let nodeOutput: unknown;
                    if (node.type === "trigger") {
                      nodeOutput = {
                        triggeredAt: new Date().toISOString(),
                        workflowId: pipeline.id,
                        workflowName: pipeline.name,
                      };
                    } else if (node.type === "dataset" || node.type === "benchmark") {
                      if (!dataset || !example) {
                        throw new Error("Dataset or benchmark node has no datasetId.");
                      }
                      nodeOutput =
                        benchmarkCollectionOutput ?? {
                          dataset: datasetNodeInfo(dataset),
                          example: benchmarkOutputForExample({
                            dataset: datasetNodeInfo(dataset),
                            example,
                          }),
                          benchmark: context["benchmark"],
                          cases: [],
                        };
                    } else if (node.type === "file_reader") {
                      nodeOutput = await executePipelineFileReader(node);
                    } else if (node.type === "code") {
                      const output = await executeCodeNode(
                        node,
                        connectedNodeInput(workflowEdges, node.id, outputsByNodeId),
                      );
                      nodeOutput =
                        output["output"] ?? output["generatedOutput"] ?? output;
                    } else if (node.type === "connector") {
                      const connectorId =
                        body.connectorId ?? stringConfigValue(node.config, "connectorId");
                      if (!connectorId) {
                        throw new Error("Connector node has no connectorId.");
                      }
                      const connector = await repository.findConnectorById(
                        connectorId as EvalConnectorId,
                      );
                      if (!connector) throw new Error("Connector not found.");
                      await authorizeConnector(c, connector);
                      const effectiveConnector = mergeConnectorWithNodeConfig(
                        connector,
                        node.config,
                      );
                      const result = await executeWithRetry(
                        effectiveConnector,
                        connectedInputContext(workflowEdges, node.id, outputsByNodeId),
                        abortSignal,
                        { restrictToConnectedInput: true },
                      );
                      nodeOutput = result.output;
                    } else if (node.type === "evaluator") {
                      const inputValue = connectedNodeInput(
                        workflowEdges,
                        node.id,
                        outputsByNodeId,
                      );
                      const currentCase =
                        iteration && outputsByNodeId.get(`loop-item:${iteration.index}`);
                      nodeOutput = {
                        caseId: iteration?.caseId ?? example?.id ?? "workflow",
                        ...(await evaluatePipelineNode({
                          node,
                          input: inputValue,
                          caseInput: currentCase,
                          exampleGolden: example?.goldenOutput ?? "",
                        })),
                      };
                    } else if (node.type === "aggregator") {
                      const inputValue = connectedNodeInput(
                        workflowEdges,
                        node.id,
                        outputsByNodeId,
                      );
                      const record =
                        inputValue &&
                        typeof inputValue === "object" &&
                        !Array.isArray(inputValue)
                          ? (inputValue as Record<string, unknown>)
                          : {};
                      const results = Array.isArray(record["results"])
                        ? record["results"]
                        : [];
                      const passed = results.filter(
                        (item) =>
                          item &&
                          typeof item === "object" &&
                          (item as Record<string, unknown>)["passed"] === true,
                      ).length;
                      nodeOutput = {
                        total: results.length,
                        passed,
                        failed: results.length - passed,
                        results,
                      };
                    } else {
                      nodeOutput = connectedNodeInput(
                        workflowEdges,
                        node.id,
                        outputsByNodeId,
                      );
                    }

                    outputsByNodeId.set(node.id, nodeOutput);
                    emitNode({
                      nodeId: node.id,
                      status: "success",
                      output: nodeOutput,
                      port: "default",
                      exampleId: iteration?.caseId ?? example?.id ?? "workflow",
                      ...(iteration ? { iteration } : {}),
                    });
                    return nodeOutput;
                  };

                  for (const node of orderedNodes) {
                    if (loopBodyNodeIds.has(node.id)) continue;

                    try {
                      if (node.type === "loop") {
                        const loopInput = connectedNodeInput(
                          workflowEdges,
                          node.id,
                          outputsByNodeId,
                        );
                        const itemsPath =
                          typeof node.config["itemsPath"] === "string"
                            ? node.config["itemsPath"]
                            : "input.cases";
                        const rawItems = valueAtPath({ input: loopInput }, itemsPath);
                        const maxItems =
                          typeof node.config["maxItems"] === "number"
                            ? Math.max(0, Math.floor(node.config["maxItems"]))
                            : 0;
                        const items = Array.isArray(rawItems)
                          ? maxItems > 0
                            ? rawItems.slice(0, maxItems)
                            : rawItems
                          : null;
                        if (!items) {
                          throw new Error(
                            `Loop items path "${itemsPath}" did not resolve to an array.`,
                          );
                        }
                        const bodyIds = reachableFromPort(
                          node.id,
                          "loop",
                          workflowEdges,
                        );
                        const bodyNodes = testNodeOrder(
                          orderedNodes.filter((item) => bodyIds.has(item.id)),
                          workflowEdges,
                        );
                        const results: unknown[] = [];
                        for (let index = 0; index < items.length; index++) {
                          const item = items[index];
                          const itemRecord =
                            item && typeof item === "object" && !Array.isArray(item)
                              ? (item as Record<string, unknown>)
                              : {};
                          const caseId =
                            typeof itemRecord["id"] === "string"
                              ? itemRecord["id"]
                              : String(index + 1);
                          const iteration = {
                            index,
                            total: items.length,
                            caseId,
                          };
                          const loopItem = {
                            index,
                            total: items.length,
                            item,
                            previousResults: results.map(summarizeLoopResult),
                          };
                          outputsByNodeId.set(node.id, loopItem);
                          outputsByNodeId.set(`${node.id}:loop`, loopItem);
                          outputsByNodeId.set(`loop-item:${index}`, loopItem);
                          emitNode({
                            nodeId: node.id,
                            status: "running",
                            output: loopItem,
                            port: "loop",
                            iteration,
                          });
                          let lastOutput: unknown = loopItem;
                          for (const bodyNode of bodyNodes) {
                            if (bodyNode.id === node.id) continue;
                            lastOutput = await executeNode(bodyNode, iteration);
                          }
                          results.push(
                            bodyNodes.length > 0
                              ? lastOutput
                              : {
                                  index,
                                  total: items.length,
                                  item,
                                },
                          );
                        }
                        const doneOutput = {
                          total: items.length,
                          results,
                        };
                        outputsByNodeId.set(node.id, doneOutput);
                        outputsByNodeId.set(`${node.id}:done`, doneOutput);
                        generatedOutput = doneOutput;
                        emitNode({
                          nodeId: node.id,
                          status: "success",
                          output: doneOutput,
                          port: "done",
                        });
                      } else {
                        generatedOutput = await executeNode(node);
                      }
                    } catch (err) {
                      const error =
                        err instanceof Error ? err : new Error(String(err));
                      emitNode({
                        nodeId: node.id,
                        status: "error",
                        error: error.message,
                      });
                      outputs.push({
                        exampleId: example?.id ?? "workflow",
                        generatedOutput: "",
                        metadata: {
                          pipelineId: pipeline.id,
                          nodeId: node.id,
                          error: error.message,
                        },
                      });
                      failed = true;
                      break;
                    }
                  }

                  if (!failed) {
                    const score = evaluatorScore(generatedOutput);
                    outputs.push({
                      exampleId: example?.id ?? "workflow",
                      generatedOutput: stringifyOutput(generatedOutput),
                      groundTruth: example?.goldenOutput ?? "",
                      customMetrics: evaluatorCustomMetrics(generatedOutput),
                      metadata: {
                        pipelineId: pipeline.id,
                        ...(score ? { score: score.score, passed: score.passed } : {}),
                      },
                    });
                  }
                }

                const execution = {
                  runId: run.id,
                  total: outputs.length,
                  passed: outputs.filter(
                    (output) =>
                      output.metadata?.["error"]
                        ? false
                        : output.metadata?.["passed"] === false
                          ? false
                          : true,
                  ).length,
                  failed: outputs.filter(
                    (output) =>
                      output.metadata?.["error"] ||
                      output.metadata?.["passed"] === false,
                  ).length,
                  avgScore:
                    outputs.length > 0
                      ? outputs.reduce(
                          (sum, output) =>
                            sum +
                            (typeof output.metadata?.["score"] === "number"
                              ? output.metadata["score"]
                              : output.metadata?.["error"]
                                ? 0
                                : 1),
                          0,
                        ) / outputs.length
                      : 0,
                  results: outputs.map((output) => ({
                    exampleId: output.exampleId,
                    generatedOutput: output.generatedOutput,
                    groundTruth: output.groundTruth ?? "",
                    score:
                      typeof output.metadata?.["score"] === "number"
                        ? output.metadata["score"]
                        : output.metadata?.["error"]
                          ? 0
                          : 1,
                    passed:
                      output.metadata?.["error"]
                        ? false
                        : output.metadata?.["passed"] === false
                          ? false
                          : true,
                    ...(output.metadata?.["error"]
                      ? { error: String(output.metadata["error"]) }
                      : {}),
                  })),
                };

                await repository.savePipelineRun({
                  pipelineId: pipeline.id,
                  runId: run.id,
                  connectorId: firstConnector?.id ?? ("workflow" as EvalConnectorId),
                  datasetId: datasetPayload?.dataset.id ?? "workflow",
                  projectId: datasetPayload?.dataset.projectId ?? pipeline.projectId,
                  status: execution.failed > 0 ? "error" : "success",
                  total: execution.total,
                  passed: execution.passed,
                  failed: execution.failed,
                  avgScore: execution.avgScore,
                  pipelineSnapshot: executionSnapshot,
                  nodeExecutions,
                  createdAt: new Date(),
                });

                emit({
                  type: "result",
                  result: {
                    pipelineId: pipeline.id,
                    run,
                    execution: {
                      ...execution,
                      results: execution.results
                        .slice(0, MAX_RESULT_PREVIEWS)
                        .map((result) => ({
                          ...result,
                          generatedOutput: stringifyOutput(
                            boundedOutputPreview(
                              result.generatedOutput,
                              MAX_RESULT_PREVIEW_CHARS,
                            ),
                          ),
                          groundTruth: stringifyOutput(
                            boundedOutputPreview(
                              result.groundTruth,
                              MAX_RESULT_PREVIEW_CHARS,
                            ),
                          ),
                        })),
                    },
                  },
                });
                closeStream();
              } catch (err) {
                const mapped = httpError(err);
                emit({ type: "error", error: mapped.error, status: mapped.status });
                closeStream();
              }
            })();
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Cache-Control": "no-cache",
          },
        });
      }

      try {
        if (abortSignal.aborted) {
          return c.json({ stopped: true, processed: 0 });
        }
        const datasetPayload = datasetId
          ? await useCases.getDataset.execute(datasetId as DatasetId)
          : null;
        const firstConnectorId =
          body.connectorId ??
          (firstConnectorNode
            ? stringConfigValue(firstConnectorNode.config, "connectorId")
            : undefined);
        const firstConnector = firstConnectorId
          ? await repository.findConnectorById(firstConnectorId as EvalConnectorId)
          : null;
        if (firstConnectorId && !firstConnector) {
          return c.json({ error: "Connector not found" }, 404);
        }
        const run = datasetPayload
          ? await useCases.startEvaluationRun.execute({
              datasetId: datasetPayload.dataset.id,
              agentVersion,
              agentUrl: firstConnector?.config.url ?? "local:workflow",
              metrics: metrics as Partial<EvaluationMetricsConfig>,
            })
          : {
              id: randomUUID() as EvaluationRunId,
              datasetId: "workflow",
              agentVersion,
              agentUrl: firstConnector?.config.url ?? "local:workflow",
              status: "completed",
              createdAt: new Date(),
            };

        const outputs: PipelineInlineOutput[] = [];
        const examples = datasetPayload
          ? uniqueDatasetExamples(datasetPayload.examples)
          : [null];
        for (const example of examples) {
          if (abortSignal.aborted) {
            if (datasetPayload) {
              await useCases.executeEvaluationInline.execute({
                runId: run.id,
                outputs,
              });
            }
            return c.json(
              {
                pipelineId: pipeline.id,
                run,
                stopped: true,
                processed: outputs.length,
              },
            );
          }
          const dataset = datasetPayload?.dataset;
          const input = example ? parseInput(example.input) : {};
          const context = example
            ? (templateContext({
                input,
                rawInput: example.input,
                context: example.context,
                groundTruth: example.goldenOutput,
                metadata: dataset
                  ? {
                      ...dataset.sourceMetadata,
                      ...example.metadata,
                    }
                  : example.metadata,
                exampleId: example.id,
              }) as Record<string, unknown>)
            : {};
          const outputsByNodeId = new Map<string, unknown>();
          let generatedOutput: unknown = {};
          let failed = false;

          for (const node of orderedNodes) {
            if (node.type === "trigger") {
              const triggerOutput = {
                triggeredAt: new Date().toISOString(),
                workflowId: pipeline.id,
                workflowName: pipeline.name,
              };
              outputsByNodeId.set(node.id, triggerOutput);
              generatedOutput = triggerOutput;
              continue;
            }

            if (node.type === "dataset" || node.type === "benchmark") {
              if (!dataset || !example) {
                throw new Error("Dataset or benchmark node has no datasetId.");
              }
              const datasetInfo = datasetNodeInfo(dataset);
              const benchmarkOutput = {
                dataset: datasetInfo,
                example: benchmarkOutputForExample({
                  dataset: datasetInfo,
                  example,
                }),
                benchmark: context["benchmark"],
              };
              outputsByNodeId.set(node.id, benchmarkOutput);
              generatedOutput = benchmarkOutput;
              continue;
            }

            if (node.type === "file_reader") {
              const output = await executePipelineFileReader(node);
              outputsByNodeId.set(node.id, output);
              generatedOutput = output;
              continue;
            }

            try {
              if (node.type === "code") {
                const output = await executeCodeNode(
                  node,
                  connectedNodeInput(workflowEdges, node.id, outputsByNodeId),
                );
                outputsByNodeId.set(node.id, output);
                generatedOutput = output["output"] ?? output["generatedOutput"] ?? output;
                continue;
              }

              if (node.type === "connector") {
                const connectorId =
                  body.connectorId ?? stringConfigValue(node.config, "connectorId");
                if (!connectorId) throw new Error("Connector node has no connectorId.");
                const connector = await repository.findConnectorById(
                  connectorId as EvalConnectorId,
                );
                if (!connector) throw new Error("Connector not found.");
                const effectiveConnector = mergeConnectorWithNodeConfig(
                  connector,
                  node.config,
                );
                const result = await executeWithRetry(
                  effectiveConnector,
                  connectedInputContext(workflowEdges, node.id, outputsByNodeId),
                  abortSignal,
                  { restrictToConnectedInput: true },
                );
                outputsByNodeId.set(node.id, result.output);
                generatedOutput = result.output;
                continue;
              }

              if (node.type === "evaluator") {
                const output = await evaluatePipelineNode({
                  node,
                  input: connectedNodeInput(workflowEdges, node.id, outputsByNodeId),
                  caseInput: context,
                  exampleGolden: example?.goldenOutput ?? "",
                });
                outputsByNodeId.set(node.id, output);
                generatedOutput = output;
                continue;
              }

              const output = connectedNodeInput(workflowEdges, node.id, outputsByNodeId);
              outputsByNodeId.set(node.id, output);
              generatedOutput = output;
            } catch (err) {
              const error = err instanceof Error ? err : new Error(String(err));
              outputs.push({
                exampleId: example?.id ?? "workflow",
                generatedOutput: "",
                metadata: {
                  pipelineId: pipeline.id,
                  nodeId: node.id,
                  error: error.message,
                },
              });
              failed = true;
              break;
            }
          }

          if (!failed) {
            const score = evaluatorScore(generatedOutput);
            outputs.push({
              exampleId: example?.id ?? "workflow",
              generatedOutput: stringifyOutput(generatedOutput),
              groundTruth: example?.goldenOutput ?? "",
              customMetrics: evaluatorCustomMetrics(generatedOutput),
              metadata: {
                pipelineId: pipeline.id,
                ...(score ? { score: score.score, passed: score.passed } : {}),
              },
            });
          }
        }

        const execution = datasetPayload
          ? await useCases.executeEvaluationInline.execute({
              runId: run.id,
              outputs,
            })
          : {
              runId: run.id,
              total: outputs.length,
              passed: outputs.filter((output) =>
                output.metadata?.["error"]
                  ? false
                  : output.metadata?.["passed"] === false
                    ? false
                    : true,
              ).length,
              failed: outputs.filter(
                (output) =>
                  output.metadata?.["error"] ||
                  output.metadata?.["passed"] === false,
              ).length,
              avgScore:
                outputs.length > 0
                  ? outputs.reduce(
                      (sum, output) =>
                        sum +
                        (typeof output.metadata?.["score"] === "number"
                          ? output.metadata["score"]
                          : output.metadata?.["error"]
                            ? 0
                            : 1),
                      0,
                    ) / outputs.length
                  : 0,
              results: outputs.map((output) => ({
                exampleId: output.exampleId,
                generatedOutput: output.generatedOutput,
                groundTruth: output.groundTruth ?? "",
                score:
                  typeof output.metadata?.["score"] === "number"
                    ? output.metadata["score"]
                    : output.metadata?.["error"]
                      ? 0
                      : 1,
                passed:
                  output.metadata?.["error"]
                    ? false
                    : output.metadata?.["passed"] === false
                      ? false
                      : true,
                ...(output.metadata?.["error"]
                  ? { error: String(output.metadata["error"]) }
                  : {}),
              })),
            };

        await repository.savePipelineRun({
          pipelineId: pipeline.id,
          runId: run.id,
          connectorId: firstConnector?.id ?? ("workflow" as EvalConnectorId),
          datasetId: datasetPayload?.dataset.id ?? "workflow",
          projectId: datasetPayload?.dataset.projectId ?? pipeline.projectId,
          status: execution.failed > 0 ? "error" : "success",
          total: execution.total,
          passed: execution.passed,
          failed: execution.failed,
          avgScore: execution.avgScore,
          pipelineSnapshot: executionSnapshot,
          createdAt: new Date(),
        });

        return c.json({
          pipelineId: pipeline.id,
          run,
          execution,
        });
      } catch (err) {
        const mapped = httpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  return app;
}
