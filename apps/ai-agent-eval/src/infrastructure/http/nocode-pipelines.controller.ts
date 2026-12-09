import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type {
  Dataset,
  DatasetExample,
  DatasetId,
  EvaluationRunId,
  EvaluationMetricsConfig,
} from "../../domain/evaluation";
import {
  createDatasetExample,
  newDatasetId,
  PASS_THRESHOLD,
} from "../../domain/evaluation";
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
import { buildDuckDbFromSQLite } from "../duckdb/sqlite-to-duckdb";
import { NoCodePipelineRepository } from "../persistence/nocode-pipeline.repository";
import { executePipelineFileReader } from "../../application/pipeline-file-reader";
import { resolveBenchmarkMetricsConfig } from "../../application/benchmark-metric-config";
import type { AuthVariables } from "./auth.middleware";
import {
  listAccessibleProjectIdsForRequest,
  requireOptionalProjectAccess,
  requireProjectAccess,
} from "./project-auth";
import type { CaseMetricScorer } from "../../application/case-metric-scorer";

type NoCodePipelineUseCases = {
  getDataset: GetDatasetUseCase;
  startEvaluationRun: StartEvaluationRunUseCase;
  executeEvaluationInline: ExecuteEvaluationInlineUseCase;
  scoreCaseMetrics: CaseMetricScorer;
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
  "entry",
  "trigger",
  "dataset",
  "file_reader",
  "benchmark",
  "loop",
  "code",
  "connector",
  "agent",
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
  fromPort: z.string().min(1).optional(),
  toPort: z.string().min(1).optional(),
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

const DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS = 600_000;
const DEFAULT_PIPELINE_CODE_NODE_TIMEOUT_MS = 300_000;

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
    metrics: resolveBenchmarkMetricsConfig({
      metrics: config["metrics"] as Partial<EvaluationMetricsConfig> | undefined,
      benchmarkId,
      profileId: stringConfigValue(config, "profileId"),
      metricPacks: Array.isArray(config["metricPacks"])
        ? config["metricPacks"].filter(
            (value): value is string => typeof value === "string",
          )
        : undefined,
    }),
    agentVersion: stringConfigValue(config, "agentVersion"),
  };
}

function isWorkflowRootNode(node: EvalPipelineNode): boolean {
  return node.type === "entry" || node.type === "trigger";
}

function isDatasetSourceNode(node: EvalPipelineNode): boolean {
  return (
    node.type === "entry" ||
    node.type === "dataset" ||
    node.type === "benchmark"
  );
}

function entryWorkflowInputs(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const inputs = Array.isArray(config["workflowInputs"])
    ? config["workflowInputs"]
    : [];
  const values: Record<string, unknown> = {};
  for (const item of inputs) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name = typeof record["name"] === "string" ? record["name"].trim() : "";
    if (!name) continue;
    values[name] = record["default"] ?? "";
  }
  return values;
}

async function buildDatasetSourceOutput(params: {
  node: EvalPipelineNode;
  datasetId: string;
  getDataset: GetDatasetUseCase;
  workflowId?: string;
  workflowName?: string;
}): Promise<{
  output: Record<string, unknown>;
  contextPatch: Record<string, unknown>;
  projectId: string;
}> {
  const { dataset, examples: loadedExamples } = await params.getDataset.execute(
    params.datasetId as DatasetId,
  );
  const examples = uniqueDatasetExamples(loadedExamples);
  const example = examples[0];
  if (!example) {
    throw new Error("Dataset has no examples to test.");
  }
  const input = parseInput(example.input);
  const datasetInfo = datasetNodeInfo(dataset);
  const contextPatch = templateContext({
    input,
    rawInput: example.input,
    context: example.context,
    groundTruth: example.goldenOutput,
    metadata: {
      ...datasetInfo.sourceMetadata,
      ...example.metadata,
    },
    exampleId: example.id,
  }) as Record<string, unknown>;
  const datasetOutput: Record<string, unknown> = {
    dataset: datasetInfo,
    example: benchmarkOutputForExample({
      dataset: datasetInfo,
      example,
    }),
    benchmark: contextPatch["benchmark"],
    cases: examples.map((item) =>
      benchmarkOutputForExample({
        dataset: datasetInfo,
        example: item,
      }),
    ),
  };
  const output =
    params.node.type === "entry"
      ? flattenEntryDatasetOutput({
          node: params.node,
          datasetOutput,
          workflowId: params.workflowId,
          workflowName: params.workflowName,
        })
      : datasetOutput;
  return { output, contextPatch, projectId: dataset.projectId };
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

  if (language === "typescript" || language === "ts") {
    return executeTypeScriptCodeNode(node, input);
  }

  return executeJavaScriptCodeNode(node, input);
}

function codeLooksLikeCallableClass(code: string) {
  return (
    /\bclass\s+\w+/.test(code) &&
    /\bdef\s+__call__\s*\(/.test(code)
  );
}

function agentCodeCallInputs(
  input: unknown,
  declaredInputs: string[],
): Record<string, unknown> {
  if (input === undefined || input === null) {
    return Object.fromEntries(declaredInputs.map((key) => [key, null]));
  }

  if (typeof input !== "object" || Array.isArray(input)) {
    const key = declaredInputs[0] ?? "input";
    return { [key]: input };
  }

  const record = input as Record<string, unknown>;
  if (declaredInputs.length === 0) {
    return record;
  }

  const kwargs: Record<string, unknown> = {};
  let matched = 0;
  for (const key of declaredInputs) {
    if (record[key] !== undefined) {
      kwargs[key] = record[key];
      matched += 1;
    }
  }
  if (matched > 0) return kwargs;

  if (declaredInputs.length === 1) {
    const only = declaredInputs[0]!;
    if (record["output"] !== undefined && Object.keys(record).length <= 3) {
      return { [only]: record["output"] };
    }
    return { [only]: record };
  }

  return {
    ...Object.fromEntries(declaredInputs.map((key) => [key, null])),
    ...record,
  };
}

function declaredAgentInputNames(node: EvalPipelineNode): string[] {
  const raw = node.config["inputs"];
  if (!Array.isArray(raw)) return ["input"];
  const names = raw
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const identifier = (item as Record<string, unknown>)["identifier"];
      return typeof identifier === "string" && identifier.trim().length > 0
        ? identifier.trim()
        : null;
    })
    .filter((value): value is string => Boolean(value));
  return names.length > 0 ? names : ["input"];
}

function declaredAgentOutputNames(node: EvalPipelineNode): string[] {
  const raw = node.config["outputs"];
  if (!Array.isArray(raw)) return ["output"];
  const names = raw
    .map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const identifier = (item as Record<string, unknown>)["identifier"];
      return typeof identifier === "string" && identifier.trim().length > 0
        ? identifier.trim()
        : null;
    })
    .filter((value): value is string => Boolean(value));
  return names.length > 0 ? names : ["output"];
}

type BunTranspiler = {
  transformSync: (code: string) => string;
};

type BunGlobal = {
  Transpiler?: new (options: { loader: "ts" | "js" }) => BunTranspiler;
};

function transpileTypeScript(code: string): string {
  const bun = (globalThis as { Bun?: BunGlobal }).Bun;
  if (bun?.Transpiler) {
    return new bun.Transpiler({ loader: "ts" }).transformSync(code);
  }
  throw new Error(
    "TypeScript code nodes require the Bun runtime (Bun.Transpiler).",
  );
}

async function executeTypeScriptCodeNode(
  node: EvalPipelineNode,
  input: unknown,
): Promise<Record<string, unknown>> {
  const code = typeof node.config["code"] === "string" ? node.config["code"] : "";
  if (code.trim().length === 0) {
    return {};
  }
  const js = transpileTypeScript(code);
  return executeJavaScriptCodeNode(
    {
      ...node,
      config: {
        ...node.config,
        language: "javascript",
        code: js,
      },
    },
    input,
  );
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
    `evals-code-node-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2)}.py`,
  );

  const useCallableClass =
    isAgentCodeNode(node) || codeLooksLikeCallableClass(code);

  const wrappedCode = useCallableClass
    ? [
        "import json",
        "import os",
        "import inspect",
        "import traceback",
        "_payload = json.loads(os.environ.get('QWERY_CODE_INPUT_JSON', '{}'))",
        "_inputs = _payload.get('inputs', {}) if isinstance(_payload, dict) else {}",
        "_declared_outputs = _payload.get('outputs', []) if isinstance(_payload, dict) else []",
        "if not isinstance(_inputs, dict):",
        "    _inputs = {'input': _inputs}",
        "_globals = {'__name__': '__user_code__'}",
        "exec(compile(" + JSON.stringify(code) + ", '<agent-code>', 'exec'), _globals)",
        "_callable_cls = None",
        "_forward_cls = None",
        "for _value in _globals.values():",
        "    if not inspect.isclass(_value):",
        "        continue",
        "    if '__call__' in _value.__dict__ and callable(_value.__dict__['__call__']):",
        "        if _callable_cls is None:",
        "            _callable_cls = _value",
        "        continue",
        "    if hasattr(_value, 'forward') and callable(getattr(_value, 'forward')):",
        "        if _forward_cls is None:",
        "            _forward_cls = _value",
        "if _callable_cls is not None:",
        "    _instance = _callable_cls()",
        "    _fn = _instance.__call__",
        "elif _forward_cls is not None:",
        "    _instance = _forward_cls()",
        "    _fn = _instance.forward",
        "elif callable(_globals.get('execute')):",
        "    _fn = _globals['execute']",
        "else:",
        "    raise NameError(",
        "        'user code must define a class with __call__(self, **inputs), '",
        "        'a class with forward(self, **inputs), or a top-level execute(**inputs) -> dict'",
        "    )",
        "_sig = inspect.signature(_fn)",
        "_kwargs = {}",
        "for _name, _param in _sig.parameters.items():",
        "    if _name == 'self':",
        "        continue",
        "    if _name in _inputs:",
        "        _kwargs[_name] = _inputs[_name]",
        "    elif _param.default is not inspect.Parameter.empty:",
        "        continue",
        "    else:",
        "        _kwargs[_name] = None",
        "_result = _fn(**_kwargs)",
        "if _result is None:",
        "    _result = {}",
        "if not isinstance(_result, dict):",
        "    raise TypeError(",
        "        f'user-code entrypoint must return dict or None — got {type(_result).__name__}'",
        "    )",
        "for _name in _declared_outputs:",
        "    if _name not in _result:",
        "        raise KeyError(f'missing_output: {_name}')",
        "print(json.dumps(_result))",
        "",
      ].join("\n")
    : [
        "import json",
        "import os",
        "input = json.loads(os.environ.get('QWERY_CODE_INPUT_JSON', '{}'))",
        "output = None",
        code,
        "print(json.dumps(output))",
        "",
      ].join("\n");

  const envPayload = useCallableClass
    ? JSON.stringify({
        inputs: agentCodeCallInputs(input, declaredAgentInputNames(node)),
        outputs: declaredAgentOutputNames(node),
      })
    : JSON.stringify(input ?? {});

  await writeFile(scriptPath, wrappedCode, "utf8");
  try {
    const { stdout } = await execFileAsync("python", [scriptPath], {
      env: {
        ...process.env,
        QWERY_CODE_INPUT_JSON: envPayload,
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

function nodeConnectorId(nodes: EvalPipelineNode[]): string | undefined {
  const node = nodes.find(
    (item) => item.type === "agent" || item.type === "connector",
  );
  return node ? stringConfigValue(node.config, "connectorId") : undefined;
}

function isAgentCodeNode(node: EvalPipelineNode) {
  return node.type === "agent" && node.config["agentType"] === "code";
}

function isAgentHttpNode(node: EvalPipelineNode) {
  if (node.type === "connector") return true;
  if (node.type !== "agent") return false;
  return node.config["agentType"] !== "code";
}

function inlineConnectorFromNode(node: EvalPipelineNode): EvalConnector {
  const methodRaw = node.config["method"];
  const method =
    methodRaw === "GET" ||
    methodRaw === "POST" ||
    methodRaw === "PUT" ||
    methodRaw === "PATCH" ||
    methodRaw === "DELETE"
      ? methodRaw
      : "POST";
  const headers =
    node.config["headers"] &&
    typeof node.config["headers"] === "object" &&
    !Array.isArray(node.config["headers"])
      ? (node.config["headers"] as Record<string, string>)
      : {};
  const timeoutMs =
    typeof node.config["timeoutMs"] === "number" &&
    Number.isFinite(node.config["timeoutMs"])
      ? node.config["timeoutMs"]
      : DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS;
  const retries =
    typeof node.config["retries"] === "number" &&
    Number.isFinite(node.config["retries"])
      ? node.config["retries"]
      : 0;
  const responsePath =
    typeof node.config["responsePath"] === "string"
      ? node.config["responsePath"]
      : null;

  return {
    id: `inline:${node.id}` as EvalConnectorId,
    projectId: "inline",
    name: node.label ?? "HTTP agent",
    type: "http",
    config: {
      url: typeof node.config["url"] === "string" ? node.config["url"] : "",
      method,
      headers,
      payloadTemplate: node.config["payloadTemplate"] ?? {},
      responsePath,
      timeoutMs: Math.max(timeoutMs, DEFAULT_PIPELINE_CONNECTOR_TIMEOUT_MS),
      retries,
    },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function resolveAgentHttpConnector(params: {
  node: EvalPipelineNode;
  repository: NoCodePipelineRepository;
  authorizeConnector: (
    c: Context<{ Variables: AuthVariables }>,
    connector: EvalConnector,
  ) => Promise<void>;
  c: Context<{ Variables: AuthVariables }>;
  fallbackConnectorId?: string;
}): Promise<EvalConnector> {
  const httpSource = params.node.config["httpSource"];
  const preferInline = httpSource === "inline";
  const connectorId = preferInline
    ? undefined
    : stringConfigValue(params.node.config, "connectorId") ??
      params.fallbackConnectorId;
  if (connectorId) {
    const connector = await params.repository.findConnectorById(
      connectorId as EvalConnectorId,
    );
    if (!connector) throw new Error("HTTP agent not found.");
    await params.authorizeConnector(params.c, connector);
    return mergeConnectorWithNodeConfig(connector, params.node.config);
  }
  const url = stringConfigValue(params.node.config, "url");
  if (!url) {
    throw new Error("HTTP agent has no connectorId or URL.");
  }
  return mergeConnectorWithNodeConfig(
    inlineConnectorFromNode(params.node),
    params.node.config,
  );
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
    if (isWorkflowRootNode(node)) walk(node.id);
  }

  if (reachable.size === 0) return [];
  return testNodeOrder(
    nodes.filter((node) => reachable.has(node.id)),
    edges.filter((edge) => reachable.has(edge.from) && reachable.has(edge.to)),
  ).filter((node) => nodeById.has(node.id));
}

function normalizeLoopEdges<
  T extends { from: string; fromPort?: string },
>(
  nodes: Array<{ id: string; type: string }>,
  edges: T[],
): T[] {
  const loopIds = new Set(
    nodes.filter((node) => node.type === "loop").map((node) => node.id),
  );
  return edges.map((edge) => {
    if (!loopIds.has(edge.from)) return edge;
    const fromPort =
      edge.fromPort && edge.fromPort !== "default" ? edge.fromPort : "loop";
    if (fromPort === edge.fromPort) return edge;
    return { ...edge, fromPort };
  });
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
      if (nodeId === startNodeId) {
        const port = edge.fromPort ?? "loop";
        if (fromPort === "loop" && port === "done") continue;
        if (fromPort === "done" && port !== "done") continue;
      }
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

function publishPortOutputs(
  nodeId: string,
  output: unknown,
  outputsByNodeId: Map<string, unknown>,
) {
  outputsByNodeId.set(nodeId, output);
  if (!output || typeof output !== "object" || Array.isArray(output)) return;
  for (const [key, value] of Object.entries(output as Record<string, unknown>)) {
    outputsByNodeId.set(`${nodeId}:${key}`, value);
  }
}

function flattenEntryDatasetOutput(params: {
  node: EvalPipelineNode;
  datasetOutput: Record<string, unknown>;
  workflowId?: string;
  workflowName?: string;
}): Record<string, unknown> {
  const cases = Array.isArray(params.datasetOutput["cases"])
    ? (params.datasetOutput["cases"] as unknown[])
    : [];
  const example =
    cases[0] ??
    params.datasetOutput["example"] ??
    null;
  const exampleRecord =
    example && typeof example === "object" && !Array.isArray(example)
      ? (example as Record<string, unknown>)
      : {};

  return {
    triggeredAt: new Date().toISOString(),
    ...(params.workflowId ? { workflowId: params.workflowId } : {}),
    ...(params.workflowName ? { workflowName: params.workflowName } : {}),
    ...entryWorkflowInputs(params.node.config),
    cases,
    ...(params.datasetOutput["dataset"]
      ? { dataset: params.datasetOutput["dataset"] }
      : {}),
    ...(params.datasetOutput["benchmark"]
      ? { benchmark: params.datasetOutput["benchmark"] }
      : {}),
    input: exampleRecord["input"] ?? exampleRecord["question"],
    question: exampleRecord["question"] ?? exampleRecord["input"],
    groundTruth: exampleRecord["groundTruth"] ?? exampleRecord["goldenOutput"],
    goldenOutput: exampleRecord["goldenOutput"] ?? exampleRecord["groundTruth"],
    context: exampleRecord["context"],
    evidence: exampleRecord["evidence"],
    difficulty: exampleRecord["difficulty"],
    databaseId: exampleRecord["databaseId"],
    sqlitePath: exampleRecord["sqlitePath"],
    metadata: exampleRecord["metadata"],
  };
}

function incomingOutputKeys(
  edges: Array<{ from: string; to: string; fromPort?: string; toPort?: string }>,
  nodeId: string,
  toPort?: string,
): string[] {
  return edges
    .filter((edge) => {
      if (edge.to !== nodeId) return false;
      if (!toPort || toPort === "default") return true;
      return (edge.toPort ?? "default") === toPort;
    })
    .map(edgeOutputKey);
}

function connectedInputContext(
  edges: Array<{ from: string; to: string; fromPort?: string; toPort?: string }>,
  nodeId: string,
  outputsByNodeId: Map<string, unknown>,
  toPort = "default",
): Record<string, unknown> {
  const inputs = incomingOutputKeys(edges, nodeId, toPort)
    .map((key) => outputsByNodeId.get(key))
    .map(normalizeNodeInput)
    .filter((value) => value !== undefined);

  if (inputs.length === 0) return {};
  if (inputs.length === 1) return { input: inputs[0] };
  return { input: inputs[0], inputs };
}

function connectedNodeInput(
  edges: Array<{ from: string; to: string; fromPort?: string; toPort?: string }>,
  nodeId: string,
  outputsByNodeId: Map<string, unknown>,
  toPort = "default",
): unknown {
  const inputs = incomingOutputKeys(edges, nodeId, toPort)
    .map((key) => outputsByNodeId.get(key))
    .map(normalizeNodeInput)
    .filter((value) => value !== undefined);

  if (inputs.length === 0) return {};
  if (inputs.length === 1) return inputs[0];
  return inputs;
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

async function evaluatePipelineNode(params: {
  node: EvalPipelineNode;
  input: unknown;
  caseInput?: unknown;
  exampleGolden?: string;
  metricScorer: CaseMetricScorer;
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
  const metricsConfig = resolveBenchmarkMetricsConfig({
    metrics: objectRecord(params.node.config["metrics"]) as
      | Partial<EvaluationMetricsConfig>
      | undefined,
    benchmarkId,
    profileId: stringConfigValue(params.node.config, "profileId"),
    metricPacks: Array.isArray(params.node.config["metricPacks"])
      ? params.node.config["metricPacks"].filter(
          (value): value is string => typeof value === "string",
        )
      : undefined,
  });
  const example = createDatasetExample({
    datasetId: newDatasetId(),
    input: stringifyOutput(
      firstDefined(
        valueAtPath(context, "case.input"),
        valueAtPath(context, "case.question"),
        valueAtPath(context, "input.input"),
        valueAtPath(context, "input.question"),
        "",
      ),
    ),
    context: stringifyOutput(normalizedCase),
    goldenOutput: expectedOutput,
    metadata: recordsFromValue(normalizedCase)[0] ?? {},
  });
  const scored = await params.metricScorer.score({
    example,
    goldenOutput: expectedOutput,
    agentOutput: generatedOutput,
    metrics: metricsConfig,
    benchmarkId,
    birdContext: {
      candidate,
      normalizedInput,
      normalizedCase,
    },
    trace: {
      finalOutput: generatedOutput,
      expectedOutput,
    },
  });
  const allMetrics = scored.metrics;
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
    bird: scored.birdContext,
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

function resolveLoopItems(
  loopInput: unknown,
  itemsPath: string,
): unknown[] | null {
  if (Array.isArray(loopInput)) return loopInput;

  const candidates = [
    valueAtPath({ input: loopInput }, itemsPath),
    valueAtPath(loopInput, itemsPath),
    itemsPath.startsWith("input.")
      ? valueAtPath(loopInput, itemsPath.slice("input.".length))
      : undefined,
    loopInput &&
    typeof loopInput === "object" &&
    !Array.isArray(loopInput)
      ? (loopInput as Record<string, unknown>)["cases"]
      : undefined,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return null;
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

function isLoopDoneOutput(value: unknown): boolean {
  const record = objectRecord(value);
  return Boolean(record && Array.isArray(record["runs"]));
}

/** Keep per-run items for the UI dropdown; drop the duplicated results[] and bound body outputs. */
function slimLoopDoneOutput(value: unknown): unknown {
  const record = objectRecord(value);
  if (!record) return boundedOutputPreview(value);
  const runs = Array.isArray(record["runs"]) ? record["runs"] : [];
  const total =
    typeof record["total"] === "number" ? record["total"] : runs.length;
  return {
    ...(typeof record["itemsPath"] === "string"
      ? { itemsPath: record["itemsPath"] }
      : {}),
    total,
    runs: runs.map((run, index) => {
      if (!run || typeof run !== "object" || Array.isArray(run)) {
        return { index, total, nodes: [] as unknown[] };
      }
      const row = run as Record<string, unknown>;
      const nodes = Array.isArray(row["nodes"]) ? row["nodes"] : [];
      return {
        index: typeof row["index"] === "number" ? row["index"] : index,
        total: typeof row["total"] === "number" ? row["total"] : total,
        ...(typeof row["caseId"] === "string" ? { caseId: row["caseId"] } : {}),
        item: row["item"],
        nodes: nodes.flatMap((node) => {
          if (!node || typeof node !== "object" || Array.isArray(node)) {
            return [];
          }
          const body = node as Record<string, unknown>;
          return [
            {
              nodeId: String(body["nodeId"] ?? ""),
              ...(typeof body["type"] === "string" ? { type: body["type"] } : {}),
              ...(typeof body["label"] === "string"
                ? { label: body["label"] }
                : {}),
              status: body["status"] === "error" ? "error" : "success",
              ...(typeof body["error"] === "string"
                ? { error: body["error"] }
                : {}),
              ...(body["output"] !== undefined
                ? {
                    output: boundedOutputPreview(
                      body["output"],
                      MAX_RESULT_PREVIEW_CHARS,
                    ),
                  }
                : {}),
            },
          ];
        }),
      };
    }),
  };
}

function previewEmittedNodeOutput(
  output: unknown,
  port?: string,
): unknown {
  if (port === "done" || isLoopDoneOutput(output)) {
    return slimLoopDoneOutput(output);
  }
  return boundedOutputPreview(output);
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
            : previewEmittedNodeOutput(execution.output, execution.port),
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

  async function getAuthorizedPipeline(
    c: Context<{ Variables: AuthVariables }>,
    pipelineId: EvalPipelineId,
  ) {
    const pipeline = await repository.findPipelineById(pipelineId);
    if (!pipeline) return null;
    await requireProjectAccess(c, pipeline.projectId);
    return pipeline;
  }

  async function authorizeConnector(
    c: Context<{ Variables: AuthVariables }>,
    connector: EvalConnector,
  ) {
    await requireProjectAccess(c, connector.projectId);
  }

  async function getAuthorizedPipelineRun(
    c: Context<{ Variables: AuthVariables }>,
    runId: string,
  ) {
    const run = await repository.findPipelineRunById(runId);
    if (!run) return null;
    const pipeline = await getAuthorizedPipeline(c, run.pipelineId);
    if (!pipeline) return null;
    return run;
  }

  app.get("/connectors", async (c) => {
    const projectId = c.req.query("projectId");
    await requireOptionalProjectAccess(c, projectId);
    // Without an explicit projectId, requireOptionalProjectAccess above is a
    // no-op — nothing gates a plain "list everything" call, so it must be
    // scoped to the caller's own projects instead of every project's rows.
    const accessibleProjectIds = projectId
      ? undefined
      : await listAccessibleProjectIdsForRequest(c);
    const connectors = await repository.listConnectors(projectId, accessibleProjectIds);
    return c.json({ connectors });
  });

  app.post(
    "/connectors",
    zValidator("json", createConnectorSchema),
    async (c) => {
      const body = c.req.valid("json");
      await requireProjectAccess(c, body.projectId ?? "default");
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
      if (body.projectId) await requireProjectAccess(c, body.projectId);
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
    await requireOptionalProjectAccess(c, projectId);
    // Same scoping as GET /connectors above — no explicit projectId means
    // requireOptionalProjectAccess never gated this request at all.
    const accessibleProjectIds = projectId
      ? undefined
      : await listAccessibleProjectIdsForRequest(c);
    const pipelines = await repository.listPipelines(projectId, accessibleProjectIds);
    return c.json({ pipelines });
  });

  app.get("/pipeline-runs", async (c) => {
    const pipelineId = c.req.query("pipelineId") as EvalPipelineId | undefined;
    const pipelineIdsRaw = c.req.query("pipelineIds")?.trim();
    if (pipelineIdsRaw) {
      const pipelineIds = Array.from(
        new Set(
          pipelineIdsRaw
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ) as EvalPipelineId[];
      if (pipelineIds.length === 0) return c.json({ runs: [] });
      if (pipelineIds.length > 32) {
        return c.json({ error: "pipelineIds accepts at most 32 ids" }, 400);
      }
      for (const id of pipelineIds) {
        const pipeline = await getAuthorizedPipeline(c, id);
        if (!pipeline) return c.json({ error: `Pipeline not found: ${id}` }, 404);
      }
      const runs = await repository.listPipelineRunsForPipelineIds(pipelineIds);
      return c.json({ runs });
    }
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
      await requireProjectAccess(c, body.projectId ?? "default");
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
      if (body.projectId) await requireProjectAccess(c, body.projectId);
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
      const edges = normalizeLoopEdges(body.nodes, body.edges);
      const orderedNodes = testNodeOrder(
        body.nodes,
        edges,
        body.targetNodeId,
      );
      const results: PipelineNodeTestResult[] = [];
      const context: Record<string, unknown> = {};
      const outputsByNodeId = new Map<string, unknown>();
      const loopBodySkipIds = new Set<string>();
      let failed = false;

      const executeBodyNode = async (
        node: EvalPipelineNode,
      ): Promise<unknown> => {
        if (abortSignal.aborted) {
          throw new Error("Pipeline test stopped");
        }
        if (node.type === "file_reader") {
          const output = await executePipelineFileReader(node);
          publishPortOutputs(node.id, output, outputsByNodeId);
          return output;
        }
        if (node.type === "code" || isAgentCodeNode(node)) {
          const output = await executeCodeNode(
            node,
            connectedNodeInput(edges, node.id, outputsByNodeId),
          );
          context["code"] = {
            ...(context["code"] &&
            typeof context["code"] === "object" &&
            !Array.isArray(context["code"])
              ? (context["code"] as Record<string, unknown>)
              : {}),
            ...output,
          };
          publishPortOutputs(node.id, output, outputsByNodeId);
          return output;
        }
        if (isAgentHttpNode(node)) {
          const effectiveConnector = await resolveAgentHttpConnector({
            node,
            repository,
            authorizeConnector,
            c,
            fallbackConnectorId:
              body.connectorId ?? nodeConnectorId(body.nodes),
          });
          const connectorContext = connectedInputContext(
            edges,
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
          publishPortOutputs(node.id, output.output, outputsByNodeId);
          return output.output;
        }
        if (node.type === "evaluator") {
          const currentCase = connectedNodeInput(
            edges,
            node.id,
            outputsByNodeId,
          );
          const output = await evaluatePipelineNode({
            node,
            input: currentCase,
            caseInput: currentCase,
            exampleGolden: stringifyOutput(context["groundTruth"]),
            metricScorer: useCases.scoreCaseMetrics,
          });
          publishPortOutputs(node.id, output, outputsByNodeId);
          return output;
        }
        const output = connectedNodeInput(
          edges,
          node.id,
          outputsByNodeId,
        );
        publishPortOutputs(node.id, output, outputsByNodeId);
        return output;
      };

      for (const node of orderedNodes) {
        const started = Date.now();
        if (loopBodySkipIds.has(node.id)) {
          continue;
        }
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

          if (isDatasetSourceNode(node)) {
            const datasetId =
              body.datasetId ?? stringConfigValue(node.config, "datasetId");
            if (node.type === "entry" && !datasetId) {
              const output = {
                triggeredAt: new Date().toISOString(),
                ...entryWorkflowInputs(node.config),
              };
              publishPortOutputs(node.id, output, outputsByNodeId);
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
            if (!datasetId) {
              throw new Error("Dataset or benchmark node has no datasetId.");
            }
            const { output, contextPatch, projectId } =
              await buildDatasetSourceOutput({
                node,
                datasetId,
                getDataset: useCases.getDataset,
                workflowId: node.type === "entry" ? node.id : undefined,
                workflowName: node.type === "entry" ? node.label : undefined,
              });
            await requireProjectAccess(c, projectId);
            Object.assign(context, contextPatch);
            publishPortOutputs(node.id, output, outputsByNodeId);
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
            publishPortOutputs(node.id, output, outputsByNodeId);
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
              edges,
              node.id,
              outputsByNodeId,
            );
            const itemsPath =
              typeof node.config["itemsPath"] === "string"
                ? node.config["itemsPath"]
                : "input.cases";
            const rawItems = resolveLoopItems(loopInput, itemsPath);
            if (!rawItems) {
              throw new Error(
                `Loop items path "${itemsPath}" did not resolve to an array.`,
              );
            }
            const maxItems =
              typeof node.config["maxItems"] === "number"
                ? Math.max(0, Math.floor(node.config["maxItems"]))
                : 0;
            const items = maxItems > 0 ? rawItems.slice(0, maxItems) : rawItems;
            const bodyIds = reachableFromPort(node.id, "loop", edges);
            for (const bodyId of bodyIds) loopBodySkipIds.add(bodyId);
            const bodyNodes = testNodeOrder(
              body.nodes.filter(
                (item) => bodyIds.has(item.id) && item.id !== node.id,
              ),
              edges,
            );
            const runResults: Array<{
              index: number;
              total: number;
              caseId?: string;
              item: unknown;
              nodes: Array<{
                nodeId: string;
                type: EvalPipelineNode["type"];
                label?: string;
                status: "success" | "error";
                output?: unknown;
                error?: string;
              }>;
              output?: unknown;
            }> = [];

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
              const loopItem = {
                index,
                total: items.length,
                item,
              };
              outputsByNodeId.set(node.id, loopItem);
              outputsByNodeId.set(`${node.id}:loop`, loopItem);
              outputsByNodeId.set(`loop-item:${index}`, loopItem);

              const runNodes: (typeof runResults)[number]["nodes"] = [];
              let lastOutput: unknown = loopItem;
              for (const bodyNode of bodyNodes) {
                try {
                  const bodyOutput = await executeBodyNode(bodyNode);
                  lastOutput = bodyOutput;
                  runNodes.push({
                    nodeId: bodyNode.id,
                    type: bodyNode.type,
                    label: bodyNode.label,
                    status: "success",
                    output: bodyOutput,
                  });
                } catch (err) {
                  const message =
                    err instanceof Error ? err.message : String(err);
                  runNodes.push({
                    nodeId: bodyNode.id,
                    type: bodyNode.type,
                    label: bodyNode.label,
                    status: "error",
                    error: message,
                  });
                  runResults.push({
                    index,
                    total: items.length,
                    caseId,
                    item,
                    nodes: runNodes,
                    output: lastOutput,
                  });
                  throw err;
                }
              }
              runResults.push({
                index,
                total: items.length,
                caseId,
                item,
                nodes: runNodes,
                output:
                  bodyNodes.length > 0
                    ? lastOutput
                    : { index, total: items.length, item },
              });
            }

            const output = {
              itemsPath,
              total: items.length,
              results: runResults.map((run) => run.output),
              runs: runResults,
            };
            outputsByNodeId.set(node.id, output);
            outputsByNodeId.set(`${node.id}:done`, output);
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

          if (node.type === "code" || isAgentCodeNode(node)) {
            const output = await executeCodeNode(
              node,
              connectedNodeInput(edges, node.id, outputsByNodeId),
            );
            context["code"] = {
              ...(context["code"] &&
              typeof context["code"] === "object" &&
              !Array.isArray(context["code"])
                ? (context["code"] as Record<string, unknown>)
                : {}),
              ...output,
            };
            publishPortOutputs(node.id, output, outputsByNodeId);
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

          if (isAgentHttpNode(node)) {
            const effectiveConnector = await resolveAgentHttpConnector({
              node,
              repository,
              authorizeConnector,
              c,
              fallbackConnectorId:
                body.connectorId ?? nodeConnectorId(body.nodes),
            });
            const connectorContext = connectedInputContext(
              edges,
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
            publishPortOutputs(node.id, output.output, outputsByNodeId);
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
              input: connectedNodeInput(edges, node.id, outputsByNodeId),
              caseInput: context,
              exampleGolden: stringifyOutput(context["groundTruth"]),
              metricScorer: useCases.scoreCaseMetrics,
            });
            publishPortOutputs(node.id, output, outputsByNodeId);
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
      const orderedNodes = triggerNodeOrder(
        pipeline.nodes,
        normalizeLoopEdges(pipeline.nodes, pipeline.edges),
      );
      if (orderedNodes.length === 0) {
        return c.json(
          { error: "Workflow has no entry point chain to execute." },
          400,
        );
      }
      const workflowEdges = normalizeLoopEdges(pipeline.nodes, pipeline.edges).filter(
        (edge) =>
          orderedNodes.some((node) => node.id === edge.from) &&
          orderedNodes.some((node) => node.id === edge.to),
      );
      const executionSnapshot: EvalPipeline = {
        ...pipeline,
        nodes: orderedNodes,
        edges: workflowEdges,
      };
      const datasetNode = orderedNodes.find((node) => isDatasetSourceNode(node));
      const datasetId =
        body.datasetId ??
        (datasetNode ? stringConfigValue(datasetNode.config, "datasetId") : undefined);
      let benchmarkId: string | undefined;
      if (datasetId) {
        const { dataset } = await useCases.getDataset.execute(datasetId as DatasetId);
        await requireProjectAccess(c, dataset.projectId);
        benchmarkId = stringConfigValue(dataset.sourceMetadata, "benchmarkId");
      }
      const firstConnectorNode = orderedNodes.find((node) => isAgentHttpNode(node));
      const evalConfig = evaluatorConfig(
        {
          ...pipeline,
          nodes: orderedNodes,
          edges: workflowEdges,
        },
        benchmarkId,
      );
      const metrics = resolveBenchmarkMetricsConfig({
        metrics: (body.metrics ?? evalConfig.metrics) as Partial<EvaluationMetricsConfig>,
        benchmarkId,
      });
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
                        : previewEmittedNodeOutput(event.output, event.port),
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
                    } else if (node.type === "entry") {
                      if (benchmarkCollectionOutput && dataset && example) {
                        nodeOutput = flattenEntryDatasetOutput({
                          node,
                          datasetOutput: {
                            ...benchmarkCollectionOutput,
                            dataset: datasetNodeInfo(dataset),
                            example: benchmarkOutputForExample({
                              dataset: datasetNodeInfo(dataset),
                              example,
                            }),
                            benchmark: context["benchmark"],
                          },
                          workflowId: pipeline.id,
                          workflowName: pipeline.name,
                        });
                      } else {
                        nodeOutput = {
                          triggeredAt: new Date().toISOString(),
                          workflowId: pipeline.id,
                          workflowName: pipeline.name,
                          ...entryWorkflowInputs(node.config),
                        };
                      }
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
                    } else if (node.type === "code" || isAgentCodeNode(node)) {
                      const output = await executeCodeNode(
                        node,
                        connectedNodeInput(workflowEdges, node.id, outputsByNodeId),
                      );
                      nodeOutput =
                        output["output"] ?? output["generatedOutput"] ?? output;
                    } else if (isAgentHttpNode(node)) {
                      const effectiveConnector = await resolveAgentHttpConnector({
                        node,
                        repository,
                        authorizeConnector,
                        c,
                        fallbackConnectorId: body.connectorId,
                      });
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
                          metricScorer: useCases.scoreCaseMetrics,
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

                    publishPortOutputs(node.id, nodeOutput, outputsByNodeId);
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
                        const rawItems = resolveLoopItems(loopInput, itemsPath);
                        const maxItems =
                          typeof node.config["maxItems"] === "number"
                            ? Math.max(0, Math.floor(node.config["maxItems"]))
                            : 0;
                        const items = rawItems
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
                        const results: Array<{
                          index: number;
                          total: number;
                          caseId?: string;
                          item: unknown;
                          nodes: Array<{
                            nodeId: string;
                            type: EvalPipelineNode["type"];
                            label?: string;
                            status: "success" | "error";
                            output?: unknown;
                            error?: string;
                          }>;
                          output?: unknown;
                        }> = [];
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
                          const runNodes: (typeof results)[number]["nodes"] = [];
                          for (const bodyNode of bodyNodes) {
                            if (bodyNode.id === node.id) continue;
                            try {
                              lastOutput = await executeNode(bodyNode, iteration);
                              runNodes.push({
                                nodeId: bodyNode.id,
                                type: bodyNode.type,
                                label: bodyNode.label,
                                status: "success",
                                output: lastOutput,
                              });
                            } catch (err) {
                              const message =
                                err instanceof Error ? err.message : String(err);
                              runNodes.push({
                                nodeId: bodyNode.id,
                                type: bodyNode.type,
                                label: bodyNode.label,
                                status: "error",
                                error: message,
                              });
                              results.push({
                                index,
                                total: items.length,
                                caseId,
                                item,
                                nodes: runNodes,
                                output: lastOutput,
                              });
                              throw err;
                            }
                          }
                          results.push({
                            index,
                            total: items.length,
                            caseId,
                            item,
                            nodes: runNodes,
                            output:
                              bodyNodes.length > 0
                                ? lastOutput
                                : {
                                    index,
                                    total: items.length,
                                    item,
                                  },
                          });
                        }
                        const doneOutput = {
                          total: items.length,
                          results: results.map((run) => run.output),
                          runs: results,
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
        const datasetExamples = datasetPayload
          ? uniqueDatasetExamples(datasetPayload.examples)
          : [];
        const examples = datasetPayload ? datasetExamples : [null];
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
              publishPortOutputs(node.id, triggerOutput, outputsByNodeId);
              generatedOutput = triggerOutput;
              continue;
            }

            if (node.type === "entry") {
              const entryOutput =
                dataset && example
                  ? flattenEntryDatasetOutput({
                      node,
                      datasetOutput: {
                        dataset: datasetNodeInfo(dataset),
                        example: benchmarkOutputForExample({
                          dataset: datasetNodeInfo(dataset),
                          example,
                        }),
                        benchmark: context["benchmark"],
                        cases: datasetExamples.map((item) =>
                          benchmarkOutputForExample({
                            dataset: datasetNodeInfo(dataset),
                            example: item,
                          }),
                        ),
                      },
                      workflowId: pipeline.id,
                      workflowName: pipeline.name,
                    })
                  : {
                      triggeredAt: new Date().toISOString(),
                      workflowId: pipeline.id,
                      workflowName: pipeline.name,
                      ...entryWorkflowInputs(node.config),
                    };
              publishPortOutputs(node.id, entryOutput, outputsByNodeId);
              generatedOutput = entryOutput;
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
                cases: datasetExamples.map((item) =>
                  benchmarkOutputForExample({
                    dataset: datasetInfo,
                    example: item,
                  }),
                ),
              };
              publishPortOutputs(node.id, benchmarkOutput, outputsByNodeId);
              generatedOutput = benchmarkOutput;
              continue;
            }

            if (node.type === "file_reader") {
              const output = await executePipelineFileReader(node);
              publishPortOutputs(node.id, output, outputsByNodeId);
              generatedOutput = output;
              continue;
            }

            try {
              if (node.type === "code" || isAgentCodeNode(node)) {
                const output = await executeCodeNode(
                  node,
                  connectedNodeInput(workflowEdges, node.id, outputsByNodeId),
                );
                publishPortOutputs(node.id, output, outputsByNodeId);
                generatedOutput = output["output"] ?? output["generatedOutput"] ?? output;
                continue;
              }

              if (isAgentHttpNode(node)) {
                const effectiveConnector = await resolveAgentHttpConnector({
                  node,
                  repository,
                  authorizeConnector,
                  c,
                  fallbackConnectorId: body.connectorId,
                });
                const result = await executeWithRetry(
                  effectiveConnector,
                  connectedInputContext(workflowEdges, node.id, outputsByNodeId),
                  abortSignal,
                  { restrictToConnectedInput: true },
                );
                publishPortOutputs(node.id, result.output, outputsByNodeId);
                generatedOutput = result.output;
                continue;
              }

              if (node.type === "evaluator") {
                const output = await evaluatePipelineNode({
                  node,
                  input: connectedNodeInput(workflowEdges, node.id, outputsByNodeId),
                  caseInput: context,
                  exampleGolden: example?.goldenOutput ?? "",
                  metricScorer: useCases.scoreCaseMetrics,
                });
                publishPortOutputs(node.id, output, outputsByNodeId);
                generatedOutput = output;
                continue;
              }

              const output = connectedNodeInput(workflowEdges, node.id, outputsByNodeId);
              publishPortOutputs(node.id, output, outputsByNodeId);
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
            const evaluatorOutput = objectRecord(generatedOutput);
            const evaluatedMetrics = evaluatorCustomMetrics(generatedOutput);
            const customMetrics = datasetPayload ? undefined : evaluatedMetrics;
            outputs.push({
              exampleId: example?.id ?? "workflow",
              generatedOutput:
                datasetPayload &&
                typeof evaluatorOutput?.["generatedOutput"] === "string"
                  ? evaluatorOutput["generatedOutput"]
                  : stringifyOutput(generatedOutput),
              groundTruth: example?.goldenOutput ?? "",
              customMetrics,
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
