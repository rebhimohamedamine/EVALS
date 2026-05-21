import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  DatasetId,
  EvaluationMetricsConfig,
} from "../../domain/evaluation";
import type { EvalTraceEvidence } from "../../domain/evaluation";
import type {
  EvalConnector,
  EvalConnectorId,
  EvalHttpMethod,
  EvalPipeline,
  EvalPipelineId,
  EvalPipelineNode,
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
import { JsonFileNoCodePipelineRepository } from "../persistence/json-file-nocode-pipeline.repository";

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
  "dataset",
  "benchmark",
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
});

const pipelineEdgeSchema = z.object({
  id: z.string().optional(),
  from: z.string().min(1),
  to: z.string().min(1),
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

const DEFAULT_METRICS: Partial<EvaluationMetricsConfig> = {
  overall: ["exact_match", "string_similarity"],
};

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
  buildDuckDbFromSQLite: typeof buildDuckDbFromSQLite;
};

type DuckDbQueryResult = {
  getRowObjectsJS: () => Promise<Array<Record<string, unknown>>>;
};

type DuckDbConnection = {
  run: (sql: string) => Promise<DuckDbQueryResult>;
  closeSync: () => void;
};

type DuckDbInstance = {
  connect: () => Promise<DuckDbConnection>;
  closeSync: () => void;
};

type DuckDbModule = {
  DuckDBInstance: {
    create: (path?: string) => Promise<DuckDbInstance>;
  };
};

type DuckDbConversionSummary = {
  duckdbPath: string;
  tableCount: number;
  rowCount: number;
  relationshipCount: number;
  tables: Array<{ name: string; rows: number }>;
};

const duckDbConversionCache = new Map<string, Promise<DuckDbConversionSummary>>();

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

function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

async function importDuckDb(): Promise<DuckDbModule> {
  const dynamicImport = new Function(
    "modulePath",
    "return import(modulePath);",
  ) as (modulePath: string) => Promise<unknown>;

  try {
    return (await dynamicImport("@duckdb/node-api")) as DuckDbModule;
  } catch {
    const require = createRequire(import.meta.url);
    const searchPaths = [
      process.cwd(),
      resolve(process.cwd(), "..", ".."),
      resolve(process.cwd(), "..", "..", "..", "another-qwery", "qwery-core"),
      resolve(
        process.cwd(),
        "..",
        "..",
        "..",
        "another-qwery",
        "qwery-core",
        "packages",
        "agent-factory-sdk",
      ),
      resolve(process.cwd(), "..", "..", "..", "qwery-core"),
      resolve(
        process.cwd(),
        "..",
        "..",
        "..",
        "qwery-core",
        "packages",
        "agent-factory-sdk",
      ),
    ];

    let lastError: unknown = null;
    for (const searchPath of searchPaths) {
      try {
        const resolvedPath = require.resolve("@duckdb/node-api", {
          paths: [searchPath],
        });
        return (await dynamicImport(pathToFileURL(resolvedPath).href)) as DuckDbModule;
      } catch (error) {
        lastError = error;
      }
    }

    throw new Error(
      `Unable to load @duckdb/node-api for SQLite to DuckDB conversion. Install it in qwery-eval or keep a neighboring qwery-core workspace with dependencies installed. Last error: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
  }
}

async function resolveSqliteMasterRef(
  connection: DuckDbConnection,
  sqliteCatalog: string,
): Promise<string> {
  const quotedCatalog = quoteIdentifier(sqliteCatalog);
  const candidates = [
    `${quotedCatalog}.main.sqlite_master`,
    `${quotedCatalog}.sqlite_master`,
    "main.sqlite_master",
    "sqlite_master",
  ];

  for (const candidate of candidates) {
    try {
      const probe = await connection.run(
        `SELECT 1 FROM ${candidate} WHERE type = 'table' LIMIT 1;`,
      );
      await probe.getRowObjectsJS();
      return candidate;
    } catch {
      // Try the next catalog shape.
    }
  }

  throw new Error(
    `Could not resolve sqlite_master for attached SQLite catalog ${sqliteCatalog}.`,
  );
}

async function buildDuckDbFromSQLite(
  sqlitePath: string,
  databaseId = "bird",
  outputPath?: string,
): Promise<DuckDbConversionSummary> {
  if (!sqlitePath || !existsSync(sqlitePath)) {
    throw new Error(`SQLite database does not exist: ${sqlitePath}`);
  }

  const duckdbPath = resolve(
    outputPath ??
      join(tmpdir(), "qwery-eval-code-node", "bird-duckdb", `${databaseId}.duckdb`),
  );
  const cacheKey = `${sqlitePath}\0${duckdbPath}`;
  const cached = duckDbConversionCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const conversion = buildDuckDbFromSQLiteUncached(sqlitePath, duckdbPath);
  duckDbConversionCache.set(cacheKey, conversion);
  try {
    return await conversion;
  } catch (error) {
    duckDbConversionCache.delete(cacheKey);
    throw error;
  }
}

async function buildDuckDbFromSQLiteUncached(
  sqlitePath: string,
  duckdbPath: string,
): Promise<DuckDbConversionSummary> {
  await mkdir(dirname(duckdbPath), { recursive: true });
  await rm(duckdbPath, { force: true });
  await rm(`${duckdbPath}.wal`, { force: true });

  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(duckdbPath);
  const connection = await instance.connect();
  const sqliteCatalog = "bird_sqlite";
  const quotedCatalog = quoteIdentifier(sqliteCatalog);

  try {
    try {
      await connection.run("INSTALL sqlite;");
    } catch {
      // The extension may already be installed or bundled.
    }
    await connection.run("LOAD sqlite;");
    await connection.run(
      `ATTACH ${sqlLiteral(sqlitePath)} AS ${quotedCatalog} (TYPE SQLITE);`,
    );

    const sqliteMasterRef = await resolveSqliteMasterRef(
      connection,
      sqliteCatalog,
    );
    const schemaResult = await connection.run(`
      SELECT name, sql
      FROM ${sqliteMasterRef}
      WHERE type = 'table'
        AND name NOT LIKE 'sqlite_%'
        AND sql IS NOT NULL
      ORDER BY name;
    `);
    const schemaRows = (await schemaResult.getRowObjectsJS()).flatMap((row) =>
      typeof row["name"] === "string" && typeof row["sql"] === "string"
        ? [{ name: row["name"], sql: row["sql"] }]
        : [],
    );

    if (schemaRows.length === 0) {
      throw new Error(`SQLite database has no user tables: ${sqlitePath}`);
    }

    let relationshipCount = 0;
    for (const row of schemaRows) {
      relationshipCount += (row.sql.match(/FOREIGN\s+KEY/gi) ?? []).length;
      const createSql = row.sql
        .replace(/AUTOINCREMENT/gi, "")
        .replace(/WITHOUT ROWID/gi, "")
        .replace(/STRICT/gi, "");
      await connection.run(createSql);
    }

    const tableSummaries: Array<{ name: string; rows: number }> = [];
    for (const row of schemaRows) {
      const tableName = row.name;
      const sourceTableCandidates = [
        `${quotedCatalog}.main.${quoteIdentifier(tableName)}`,
        `${quotedCatalog}.${quoteIdentifier(tableName)}`,
      ];

      let inserted = false;
      for (const sourceTableRef of sourceTableCandidates) {
        try {
          await connection.run(`
            INSERT INTO ${quoteIdentifier(tableName)}
            SELECT *
            FROM ${sourceTableRef};
          `);
          inserted = true;
          break;
        } catch {
          // Try the next source namespace.
        }
      }

      if (!inserted) {
        throw new Error(`Could not copy rows for SQLite table ${tableName}.`);
      }

      const countResult = await connection.run(
        `SELECT COUNT(*) AS rows FROM ${quoteIdentifier(tableName)};`,
      );
      const countRows = await countResult.getRowObjectsJS();
      const countValue = countRows[0]?.["rows"];
      tableSummaries.push({
        name: tableName,
        rows:
          typeof countValue === "number"
            ? countValue
            : Number.parseInt(String(countValue ?? "0"), 10),
      });
    }

    const indexResult = await connection.run(`
      SELECT name, sql
      FROM ${sqliteMasterRef}
      WHERE type = 'index'
        AND sql IS NOT NULL
      ORDER BY name;
    `);
    const indexRows = await indexResult.getRowObjectsJS();
    for (const row of indexRows) {
      if (typeof row["sql"] !== "string") continue;
      try {
        await connection.run(row["sql"]);
      } catch {
        // Index syntax differs across engines; data and relationships are the priority.
      }
    }

    const rowCount = tableSummaries.reduce((sum, table) => sum + table.rows, 0);
    if (tableSummaries.length === 0 || rowCount === 0) {
      throw new Error(
        `DuckDB conversion produced no rows for ${sqlitePath}. Refusing to use empty database.`,
      );
    }

    return {
      duckdbPath,
      tableCount: tableSummaries.length,
      rowCount,
      relationshipCount,
      tables: tableSummaries,
    };
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

function evaluatorConfig(pipeline: EvalPipeline): PipelineEvaluatorConfig {
  const node = findNode(pipeline, "evaluator");
  const config = node?.config ?? {};
  return {
    metrics:
      (config["metrics"] as Partial<EvaluationMetricsConfig> | undefined) ??
      DEFAULT_METRICS,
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

async function executeCodeNode(
  node: EvalPipelineNode,
  context: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const mode =
    typeof node.config["mode"] === "string"
      ? node.config["mode"]
      : "bird_sqlite_to_qwery_duckdb";

  if (mode === "custom_javascript") {
    return executeCustomCodeNode(node, context);
  }

  if (mode !== "bird_sqlite_to_qwery_duckdb") {
    return {};
  }

  const benchmark = context["benchmark"];
  const benchmarkRecord =
    benchmark && typeof benchmark === "object" && !Array.isArray(benchmark)
      ? (benchmark as Record<string, unknown>)
      : {};
  const rawSqlitePath =
    typeof benchmarkRecord["sqlitePath"] === "string"
      ? benchmarkRecord["sqlitePath"]
      : "";
  const databaseId =
    typeof benchmarkRecord["databaseId"] === "string"
      ? benchmarkRecord["databaseId"]
      : "bird";
  const namePrefix =
    typeof node.config["namePrefix"] === "string"
      ? node.config["namePrefix"]
      : "BIRD";

  const sqlitePath = resolveBirdSqlitePath({
    rawSqlitePath,
    databaseId,
  });
  const conversion = await buildDuckDbFromSQLite(sqlitePath, databaseId);
  const datasource = {
    name: `${namePrefix} ${databaseId}`,
    provider: "duckdb",
    driver: "duckdb",
    kind: "embedded",
    config: {
      database: conversion.duckdbPath,
      databaseId,
    },
  };

  return {
    datasources: [datasource],
    datasource,
    datasourceProvider: "duckdb",
    datasourceDriver: "duckdb",
    sqliteExists: sqlitePath ? existsSync(sqlitePath) : false,
    rawSqlitePath,
    sqlitePath,
    duckdbPath: conversion.duckdbPath,
    tableCount: conversion.tableCount,
    rowCount: conversion.rowCount,
    relationshipCount: conversion.relationshipCount,
    tables: conversion.tables,
    databaseId,
  };
}

async function executeCustomCodeNode(
  node: EvalPipelineNode,
  context: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const code = typeof node.config["code"] === "string" ? node.config["code"] : "";
  if (code.trim().length === 0) {
    return {};
  }

  const AsyncFunction = Object.getPrototypeOf(async function () {})
    .constructor as {
    new (...args: string[]): (
      context: Record<string, unknown>,
      helpers: CodeNodeHelpers,
    ) => Promise<unknown>;
  };
  const helpers: CodeNodeHelpers = {
    existsSync,
    fs: {
      copyFile,
      mkdir,
      readFile,
      rm,
      writeFile,
    },
    path: {
      dirname,
      join,
      resolve,
    },
    tmpdir,
    outputDir: resolve(tmpdir(), "qwery-eval-code-node"),
    buildDuckDbFromSQLite,
  };

  const result = await new AsyncFunction("context", "helpers", code)(
    context,
    helpers,
  );

  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return { output: result };
  }

  return result as Record<string, unknown>;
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
  context: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const mergedCodeOutput: Record<string, unknown> = {};

  for (const node of codeNodes(pipeline)) {
    Object.assign(
      mergedCodeOutput,
      await executeCodeNode(node, {
        ...context,
        code: mergedCodeOutput,
      }),
    );
  }

  return {
    ...context,
    code: mergedCodeOutput,
  };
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
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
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

function templateContext(params: {
  input: unknown;
  rawInput?: string;
  context?: unknown;
  groundTruth?: unknown;
  metadata?: Record<string, unknown>;
  exampleId?: string;
}) {
  const metadata = params.metadata ?? {};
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
): Promise<ConnectorExecutionResult> {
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

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= connector.config.retries; attempt++) {
    if (abortSignal?.aborted) {
      throw new Error("Pipeline execution stopped");
    }
    const started = Date.now();
    const controller = new AbortController();
    const abortHandler = () => controller.abort();
    abortSignal?.addEventListener("abort", abortHandler, { once: true });
    const timeout = setTimeout(
      () => controller.abort(),
      connector.config.timeoutMs,
    );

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
      lastError = err instanceof Error ? err : new Error(String(err));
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

export function createNoCodePipelineRoutes(useCases: NoCodePipelineUseCases) {
  const app = new Hono();
  const repository = new JsonFileNoCodePipelineRepository();

  app.get("/connectors", async (c) => {
    const projectId = c.req.query("projectId");
    const connectors = await repository.listConnectors(projectId);
    return c.json({ connectors });
  });

  app.post(
    "/connectors",
    zValidator("json", createConnectorSchema),
    async (c) => {
      const body = c.req.valid("json");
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

      const body = c.req.valid("json");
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
    const pipelines = await repository.listPipelines(projectId);
    return c.json({ pipelines });
  });

  app.post(
    "/pipelines",
    zValidator("json", createPipelineSchema),
    async (c) => {
      const body = c.req.valid("json");
      const pipeline = createEvalPipeline(body);
      await repository.savePipeline(pipeline);
      return c.json(pipeline, 201);
    },
  );

  app.get("/pipelines/:pipelineId", async (c) => {
    const pipeline = await repository.findPipelineById(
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
      const pipeline = await repository.findPipelineById(
        c.req.param("pipelineId") as EvalPipelineId,
      );
      if (!pipeline) return c.json({ error: "Pipeline not found" }, 404);

      const body = c.req.valid("json");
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
            const { dataset, examples } = await useCases.getDataset.execute(
              datasetId as DatasetId,
            );
            const example = examples[0];
            if (!example) {
              throw new Error("Dataset has no examples to test.");
            }
            const input = parseInput(example.input);
            Object.assign(
              context,
              templateContext({
                input,
                rawInput: example.input,
                context: example.context,
                groundTruth: example.goldenOutput,
                metadata: example.metadata,
                exampleId: example.id,
              }),
            );
            const output = {
              dataset: {
                id: dataset.id,
                name: dataset.name,
                projectId: dataset.projectId,
              },
              example: {
                id: example.id,
                input: example.input,
                groundTruth: example.goldenOutput,
                metadata: example.metadata,
              },
              benchmark: context["benchmark"],
            };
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
            const output = await executeCodeNode(node, context);
            context["code"] = {
              ...(context["code"] &&
              typeof context["code"] === "object" &&
              !Array.isArray(context["code"])
                ? (context["code"] as Record<string, unknown>)
                : {}),
              ...output,
            };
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
            const effectiveConnector = mergeConnectorWithNodeConfig(
              connector,
              node.config,
            );
            const output = await executeWithRetry(
              effectiveConnector,
              context,
              abortSignal,
            );
            context["connector"] = output.output;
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
            const output = {
              metrics:
                node.config["metrics"] ??
                DEFAULT_METRICS,
              input: context["input"],
              output: context["connector"],
              groundTruth: context["groundTruth"],
            };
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
      const pipeline = await repository.findPipelineById(
        c.req.param("pipelineId") as EvalPipelineId,
      );
      if (!pipeline) return c.json({ error: "Pipeline not found" }, 404);

      const body = c.req.valid("json");
      const abortSignal = c.req.raw.signal;
      const datasetId = body.datasetId ?? pipelineDatasetId(pipeline);
      const connectorId = body.connectorId ?? pipelineConnectorId(pipeline);
      if (!datasetId) {
        return c.json({ error: "Pipeline has no dataset node datasetId" }, 400);
      }
      if (!connectorId) {
        return c.json(
          { error: "Pipeline has no connector node connectorId" },
          400,
        );
      }

      const connector = await repository.findConnectorById(
        connectorId as EvalConnectorId,
      );
      if (!connector) return c.json({ error: "Connector not found" }, 404);
      const connectorNode = findNode(pipeline, "connector");
      const effectiveConnector = mergeConnectorWithNodeConfig(
        connector,
        connectorNode?.config,
      );

      const evalConfig = evaluatorConfig(pipeline);
      const metrics = body.metrics ?? evalConfig.metrics ?? DEFAULT_METRICS;
      const agentVersion =
        body.agentVersion ??
        evalConfig.agentVersion ??
        `connector:${effectiveConnector.name}`;

      try {
        if (abortSignal.aborted) {
          return c.json({ stopped: true, processed: 0 });
        }
        const { dataset, examples } = await useCases.getDataset.execute(
          datasetId as DatasetId,
        );
        const run = await useCases.startEvaluationRun.execute({
          datasetId: dataset.id,
          agentVersion,
          agentUrl: effectiveConnector.config.url,
          metrics: metrics as Partial<EvaluationMetricsConfig>,
        });

        const outputs = [];
        for (const example of examples) {
          if (abortSignal.aborted) {
            await useCases.executeEvaluationInline.execute({
              runId: run.id,
              outputs,
            });
            return c.json(
              {
                pipelineId: pipeline.id,
                run,
                stopped: true,
                processed: outputs.length,
              },
            );
          }
          const input = parseInput(example.input);
          const context = templateContext({
            input,
            rawInput: example.input,
            context: example.context,
            groundTruth: example.goldenOutput,
            metadata: example.metadata,
            exampleId: example.id,
          }) as Record<string, unknown>;
          let executionContext: Record<string, unknown>;
          try {
            executionContext = await applyCodeNodes(pipeline, context);
          } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            outputs.push({
              exampleId: example.id,
              generatedOutput: "",
              metadata: {
                pipelineId: pipeline.id,
                connectorId: effectiveConnector.id,
                error: error.message,
                stage: "code",
              },
              trace: traceForConnectorCall({ connector: effectiveConnector, error }),
            });
            continue;
          }
          const codeOutput =
            executionContext["code"] &&
            typeof executionContext["code"] === "object" &&
            !Array.isArray(executionContext["code"])
              ? (executionContext["code"] as Record<string, unknown>)
              : {};
          if (
            typeof codeOutput["rawSqlitePath"] === "string" &&
            codeOutput["rawSqlitePath"].length > 0 &&
            codeOutput["sqliteExists"] === false
          ) {
            const errorMessage =
              `BIRD SQLite datasource is missing for ${codeOutput["databaseId"]}. ` +
              `Expected ${codeOutput["rawSqlitePath"]}. Re-import BIRD with a valid datasourceRoot or set BIRD_SQLITE_ROOT.`;
            outputs.push({
              exampleId: example.id,
              generatedOutput: "",
              metadata: {
                pipelineId: pipeline.id,
                connectorId: effectiveConnector.id,
                code: codeOutput,
                error: errorMessage,
              },
              trace: traceForConnectorCall({
                connector: effectiveConnector,
                error: new Error(errorMessage),
              }),
            });
            continue;
          }

          try {
            const result = await executeWithRetry(
              effectiveConnector,
              executionContext,
              abortSignal,
            );
            outputs.push({
              exampleId: example.id,
              generatedOutput: stringifyOutput(result.output),
              durationMs: result.latencyMs,
              metadata: {
                pipelineId: pipeline.id,
                connectorId: effectiveConnector.id,
                code: executionContext["code"],
                request: result.request,
                response: result.response,
              },
              trace: traceForConnectorCall({ connector: effectiveConnector, result }),
            });
          } catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            outputs.push({
              exampleId: example.id,
              generatedOutput: "",
              metadata: {
                pipelineId: pipeline.id,
                connectorId: effectiveConnector.id,
                error: error.message,
              },
              trace: traceForConnectorCall({ connector: effectiveConnector, error }),
            });
          }
        }

        const execution = await useCases.executeEvaluationInline.execute({
          runId: run.id,
          outputs,
        });

        await repository.savePipelineRun({
          pipelineId: pipeline.id,
          runId: run.id,
          connectorId: connector.id,
          datasetId: dataset.id,
          projectId: dataset.projectId,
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
