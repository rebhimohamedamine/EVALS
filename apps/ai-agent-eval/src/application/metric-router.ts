import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  PASS_THRESHOLD,
  computeAllMetrics,
  computeChartMetrics,
  type EvalSessionEvidence,
  type EvalTraceEvidence,
  type EvaluationMetricsConfig,
  type MetricDetailValue,
  type MetricName,
  type MetricResult,
} from "../domain/evaluation";
import type {
  EvaluationArtifacts,
  EvaluationContext,
  MetricDefinition,
} from "../domain/eval-architecture";
import { MetricRegistry } from "../domain/registries/metric.registry";
import { importDuckDb } from "../infrastructure/duckdb/sqlite-to-duckdb";
import { computeSetF1 } from "../domain/sql/set-f1";
import { extractSqlStructureAuto, type SqlStructure } from "../domain/sql/sql-structure";
import { newInteractionId, type InteractionEnv } from "../domain/interaction";
import {
  buildQueryDecompositionPrompt,
  buildSqlStepDecompositionPrompt,
  QUERY_DECOMPOSITION_RUBRIC,
  SQL_STEP_DECOMPOSITION_RUBRIC,
} from "../rubrics/query-decomposition";
import type { LLMJudgeClient } from "./use-cases/judge-interaction.use-case";
import { sampleExecutionRows } from "./execution-row-sample";

export type QueryRows = Array<Record<string, unknown>>;
export type SqlExecution =
  | { ok: true; rows: QueryRows }
  | { ok: false; error: string };

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeSql(sql: string): string {
  return normalize(sql)
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/;+\s*$/g, "");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i]![j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1]![j - 1]!
          : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
    }
  }
  return dp[m]![n]!;
}

function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return Math.max(0, 1 - levenshtein(a, b) / maxLen);
}

function keywordSet(text: string): Set<string> {
  return new Set(
    normalize(text)
      .split(/\W+/)
      .filter((token) => token.length >= 3),
  );
}

function keywordOverlap(a: string, b: string): number {
  const left = keywordSet(a);
  const right = keywordSet(b);
  if (left.size === 0) return right.size > 0 ? 1 : 0;
  let overlap = 0;
  for (const value of left) {
    if (right.has(value)) overlap += 1;
  }
  return overlap / left.size;
}

function isSqlSyntaxValid(sql: string): boolean {
  const value = sql.trim().toLowerCase();
  if (!/^(select|with|insert|update|delete)\b/.test(value)) return false;
  return (value.match(/\(/g) ?? []).length === (value.match(/\)/g) ?? []).length;
}

export function isReadOnlySql(sql: string): boolean {
  return /^(select|with)\b/i.test(sql.trim());
}

function sqlCandidate(artifacts: EvaluationArtifacts, fallback: string): string {
  return artifacts.sql?.trim() || fallback.trim();
}

function buildMetricResult(
  metric: MetricDefinition,
  score: number,
  detail?: string,
  details?: Record<string, MetricDetailValue>,
  labels?: Record<string, string>,
): MetricResult {
  return {
    metric: metric.id as MetricName,
    category:
      metric.domain === "agent"
        ? "overall"
        : metric.domain === "sql"
          ? "sql"
          : "custom",
    score,
    passed: score >= PASS_THRESHOLD,
    ...(detail ? { detail } : {}),
    ...(details ? { details } : {}),
    ...(labels ? { labels } : {}),
  };
}

async function executeRegistryMetric(
  definition: MetricDefinition,
  context: EvaluationContext,
  judgeClient?: LLMJudgeClient,
): Promise<MetricResult | null> {
  const candidateSql = sqlCandidate(context.artifacts, context.artifacts.rawResponse);
  const finalAnswer =
    context.artifacts.finalAnswer?.trim() || context.artifacts.rawResponse.trim();

  switch (definition.id) {
    case "sql_exact_match": {
      const score = normalize(context.goldenOutput) === normalize(candidateSql) ? 1 : 0;
      return buildMetricResult(definition, score);
    }
    case "sql_normalized_match": {
      const score =
        normalizeSql(context.goldenOutput) === normalizeSql(candidateSql) ? 1 : 0;
      return buildMetricResult(definition, score);
    }
    case "sql_syntax_valid": {
      return buildMetricResult(
        definition,
        isSqlSyntaxValid(candidateSql) ? 1 : 0,
      );
    }
    case "valid_sql_rate": {
      return scoreValidSqlRate(definition, context, candidateSql);
    }
    case "execution_accuracy": {
      return scoreExecutionAccuracy(definition, context, candidateSql);
    }
    case "table_retrieval_f1": {
      return scoreSqlStructureF1(definition, context, candidateSql, "tables");
    }
    case "column_mapping_f1": {
      return scoreSqlStructureF1(definition, context, candidateSql, "columns");
    }
    case "join_key_f1": {
      return scoreSqlStructureF1(definition, context, candidateSql, "joinKeys");
    }
    case "domain_knowledge_f1": {
      return scoreSqlStructureF1(definition, context, candidateSql, "predicates");
    }
    case "query_decomposition_score": {
      return scoreQueryDecomposition(definition, context, candidateSql, judgeClient);
    }
    case "task_completion": {
      const overlap = keywordOverlap(context.goldenOutput, finalAnswer);
      const sim = similarity(normalize(context.goldenOutput), normalize(finalAnswer));
      const score = Math.max(overlap, sim);
      return buildMetricResult(
        definition,
        score,
        `keyword_overlap=${overlap.toFixed(2)} similarity=${sim.toFixed(2)}`,
      );
    }
    default:
      return buildMetricResult(definition, 0, "Unsupported registry metric");
  }
}

export function resolveGoldenSql(context: EvaluationContext): string {
  const metadata = context.case.metadata ?? {};
  const candidates = [
    metadata["spiderGoldenSql"],
    metadata["wikiSqlGoldenSql"],
    metadata["birdGoldenSql"],
    metadata["birdGroundTruthSql"],
    metadata["spider2LiteGoldenSql"],
    context.goldenOutput,
  ];
  return candidates.find((value): value is string =>
    typeof value === "string" && value.trim().length > 0,
  )?.trim() ?? "";
}

// Ground-truth intermediate sub-SQL steps for a case, authored under this
// metadata key (see queryDecompositionScore / the fine-grained SQL metrics
// plan's WS-5). No existing benchmark import (BIRD/Spider/etc.) populates
// this — it's new, and only present on cases an author has explicitly
// annotated. Absence here doesn't mean query_decomposition_score is
// skipped: scoreQueryDecomposition falls back to generating steps from the
// golden SQL. It's only truly "not applicable" when neither exists.
export function resolveSubSqlSteps(context: EvaluationContext): string[] | null {
  const steps = context.case.metadata?.["subSqlSteps"];
  if (!Array.isArray(steps)) return null;
  const trimmed = steps.filter(
    (step): step is string => typeof step === "string" && step.trim().length > 0,
  );
  return trimmed.length > 0 ? trimmed : null;
}

export function resolveDatabasePath(context: EvaluationContext): string | null {
  const metadata = context.case.metadata ?? {};
  const candidates = [
    metadata["sqlitePath"],
    metadata["datasourcePath"],
    metadata["duckdbPath"],
  ];
  const value = candidates.find((candidate): candidate is string =>
    typeof candidate === "string" && candidate.trim().length > 0,
  );
  if (!value) return null;
  return resolve(value);
}

export type MysqlConnectionConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
};

// A future MySQL-backed benchmark could attach a per-row connection under
// metadata.datasources/datasource directly (the same convention
// resolveTemplateDatasources in suite-runner.ts uses client-side) — checked
// first so it takes priority if ever present.
export function resolveMysqlConnection(context: EvaluationContext): MysqlConnectionConfig | null {
  const metadata = context.case.metadata ?? {};
  const sources = [metadata["datasources"], metadata["datasource"]];
  for (const source of sources) {
    const entries = Array.isArray(source) ? source : source ? [source] : [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      if (record["provider"] !== "mysql") continue;
      const config = record["config"];
      if (!config || typeof config !== "object") continue;
      const cfg = config as Record<string, unknown>;
      const host = cfg["host"];
      const port = cfg["port"];
      const user = cfg["username"] ?? cfg["user"];
      const password = cfg["password"];
      const database = cfg["database"];
      if (
        typeof host === "string" &&
        typeof port === "number" &&
        typeof user === "string" &&
        typeof password === "string" &&
        typeof database === "string"
      ) {
        return { host, port, user, password, database };
      }
    }
  }

  // BEAVER rows don't carry a connection in their stored metadata (re-uploading
  // every example just to attach one would be wasteful — evals/evaluation/
  // beaver.evaluation.ts in qwery-core no longer does that). The connection is
  // fully deterministic from beaverDbId alone, using the same per-database
  // scoped-user convention beaver-mysql.ts provisions: username
  // "beaver_<dbId>", one shared password/host/port for the whole local
  // container. Keep these env var names in sync with that file (and with
  // suite-runner.ts's mirror of this same derivation) if either changes.
  const beaverDbId = metadata["beaverDbId"];
  if (typeof beaverDbId === "string" && beaverDbId.length > 0) {
    return {
      host: process.env["BEAVER_MYSQL_HOST"] ?? "127.0.0.1",
      port: Number(process.env["BEAVER_MYSQL_PORT"] ?? 3307),
      user: `beaver_${beaverDbId}`,
      password: process.env["BEAVER_MYSQL_SCOPED_PASSWORD"] ?? "beaver-scoped-eval",
      database: beaverDbId,
    };
  }

  return null;
}

async function scoreValidSqlRate(
  definition: MetricDefinition,
  context: EvaluationContext,
  candidateSql: string,
): Promise<MetricResult> {
  if (!candidateSql) {
    return buildMetricResult(definition, 0, "missing predicted SQL");
  }
  if (!isReadOnlySql(candidateSql)) {
    return buildMetricResult(definition, 0, "predicted SQL is not read-only");
  }

  const mysqlConnection = resolveMysqlConnection(context);
  const databasePath = mysqlConnection ? null : resolveDatabasePath(context);
  if (!mysqlConnection && !databasePath) {
    return buildMetricResult(definition, 0, "missing datasource path");
  }

  const execution = mysqlConnection
    ? await executeMysql(mysqlConnection, candidateSql)
    : await executeSql(databasePath!, candidateSql);
  if (execution.ok === false) {
    return buildMetricResult(
      definition,
      0,
      `predicted SQL failed: ${execution.error}`,
    );
  }
  return buildMetricResult(
    definition,
    1,
    `executed ${execution.rows.length} row(s)`,
  );
}

async function scoreExecutionAccuracy(
  definition: MetricDefinition,
  context: EvaluationContext,
  candidateSql: string,
): Promise<MetricResult> {
  const goldenSql = resolveGoldenSql(context);
  if (!candidateSql) {
    return buildMetricResult(definition, 0, "missing predicted SQL");
  }
  if (!goldenSql) {
    return buildMetricResult(definition, 0, "missing golden SQL");
  }
  if (!isReadOnlySql(candidateSql) || !isReadOnlySql(goldenSql)) {
    return buildMetricResult(definition, 0, "only read-only SQL can be executed");
  }

  const mysqlConnection = resolveMysqlConnection(context);
  const databasePath = mysqlConnection ? null : resolveDatabasePath(context);
  if (!mysqlConnection && !databasePath) {
    return buildMetricResult(definition, 0, "missing datasource path");
  }

  const [golden, predicted] = await Promise.all([
    mysqlConnection ? executeMysql(mysqlConnection, goldenSql) : executeSql(databasePath!, goldenSql),
    mysqlConnection ? executeMysql(mysqlConnection, candidateSql) : executeSql(databasePath!, candidateSql),
  ]);
  if (golden.ok === false) {
    return buildMetricResult(definition, 0, `golden SQL failed: ${golden.error}`);
  }
  if (predicted.ok === false) {
    return buildMetricResult(
      definition,
      0,
      `predicted SQL failed: ${predicted.error}`,
    );
  }

  const comparison = compareResultSets({
    expected: golden.rows,
    actual: predicted.rows,
    ordered: hasOrderBy(goldenSql) || hasOrderBy(candidateSql),
  });
  const sample = sampleExecutionRows({
    goldenRows: golden.rows,
    predictedRows: predicted.rows,
  });
  return buildMetricResult(definition, comparison.match ? 1 : 0, comparison.detail, {
    execution: sample,
  });
}

const SQL_STRUCTURE_FIELD_LABEL: Record<keyof SqlStructure, string> = {
  tables: "tables",
  columns: "columns",
  joinKeys: "join keys",
  predicates: "predicates",
};

/**
 * Shared scorer for the four parser-derived F1 metrics (table/column/join/predicate).
 * Static — parses golden vs. predicted SQL text with node-sql-parser, no execution
 * against a live datasource, unlike scoreExecutionAccuracy/scoreValidSqlRate above.
 */
function scoreSqlStructureF1(
  definition: MetricDefinition,
  context: EvaluationContext,
  candidateSql: string,
  field: keyof SqlStructure,
): MetricResult {
  const goldenSql = resolveGoldenSql(context);
  if (!candidateSql) {
    return buildMetricResult(definition, 0, "missing predicted SQL");
  }
  if (!goldenSql) {
    return buildMetricResult(definition, 0, "missing golden SQL");
  }

  let goldenStructure: SqlStructure;
  try {
    goldenStructure = extractSqlStructureAuto(goldenSql);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return buildMetricResult(definition, 0, `failed to parse golden SQL: ${message}`);
  }

  let predictedStructure: SqlStructure;
  try {
    predictedStructure = extractSqlStructureAuto(candidateSql);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return buildMetricResult(definition, 0, `failed to parse predicted SQL: ${message}`);
  }

  const result = computeSetF1(predictedStructure[field], goldenStructure[field]);
  const label = SQL_STRUCTURE_FIELD_LABEL[field];
  return buildMetricResult(
    definition,
    result.f1,
    `${label}: precision=${result.precision.toFixed(2)} recall=${result.recall.toFixed(2)}`,
    {
      truePositives: result.truePositives,
      predictedOnly: result.predictedOnly,
      goldOnly: result.goldOnly,
    },
  );
}

function newInlineInteraction(taskType: string, payload: Record<string, unknown>) {
  return {
    id: newInteractionId(),
    task_type: taskType,
    env: (process.env["NODE_ENV"] === "production" ? "prod" : "dev") as InteractionEnv,
    app: "ai-agent-eval",
    agent_name: "inline-eval",
    agent_version: "inline",
    model_name: "unknown",
    model_version: null,
    payload,
    created_at: new Date(),
  };
}

/**
 * Asks the judge model to decompose the golden SQL into reasoning steps, for
 * cases with no author-annotated subSqlSteps. Returns null (rather than
 * throwing) on any failure or unusable response, since this is a best-effort
 * fallback — callers treat null the same as "no steps available".
 */
async function generateSubSqlSteps(
  question: string,
  goldenSql: string,
  judgeClient: LLMJudgeClient,
): Promise<string[] | null> {
  try {
    const response = await judgeClient.judge({
      rubric: SQL_STEP_DECOMPOSITION_RUBRIC,
      interaction: newInlineInteraction(SQL_STEP_DECOMPOSITION_RUBRIC.taskType, {
        question,
        goldenSql,
      }),
      prompt: buildSqlStepDecompositionPrompt({ question, goldenSql }),
    });

    const steps = response.metrics.find(
      (metric) => metric.metricName === "sql_decomposition_steps",
    )?.details?.["steps"];
    if (!Array.isArray(steps)) return null;

    const trimmed = steps.filter(
      (step): step is string => typeof step === "string" && step.trim().length > 0,
    );
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Returns null (not a scored 0) when there's no way to judge decomposition
 * for this case — no judge client was supplied, or there are neither
 * author-annotated subSqlSteps nor a golden SQL to generate steps from.
 * That's "not applicable", not "failed". Every other metric in this file
 * always returns a MetricResult; this is the one exception, and
 * executeResolvedMetrics filters the nulls out.
 */
async function scoreQueryDecomposition(
  definition: MetricDefinition,
  context: EvaluationContext,
  candidateSql: string,
  judgeClient: LLMJudgeClient | undefined,
): Promise<MetricResult | null> {
  if (!judgeClient) return null;

  const question =
    typeof context.case.input === "string" ? context.case.input : context.goldenOutput;

  let subSqlSteps = resolveSubSqlSteps(context);
  let stepsSource: "annotated" | "generated" = "annotated";

  if (!subSqlSteps) {
    const goldenSql = resolveGoldenSql(context);
    if (!goldenSql) return null;
    subSqlSteps = await generateSubSqlSteps(question, goldenSql, judgeClient);
    if (!subSqlSteps) return null;
    stepsSource = "generated";
  }

  const prompt = buildQueryDecompositionPrompt({ question, subSqlSteps, candidateSql });

  try {
    const response = await judgeClient.judge({
      rubric: QUERY_DECOMPOSITION_RUBRIC,
      interaction: newInlineInteraction(QUERY_DECOMPOSITION_RUBRIC.taskType, {
        question,
        subSqlSteps,
        candidateSql,
      }),
      prompt,
    });

    const judged = response.metrics.find(
      (metric) => metric.metricName === "query_decomposition_score",
    );
    if (!judged) {
      return buildMetricResult(definition, 0, "LLM judge did not return this metric");
    }

    const score = Math.max(0, Math.min(1, Number(judged.score)));
    return buildMetricResult(
      definition,
      score,
      judged.reason ?? judged.label ?? "LLM judge score",
      judged.details,
      {
        judge_model: response.model,
        rubric_version: QUERY_DECOMPOSITION_RUBRIC.version,
        steps_source: stepsSource,
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return buildMetricResult(definition, 0, `LLM judge failed: ${message}`);
  }
}

export async function executeSql(
  databasePath: string,
  sql: string,
): Promise<SqlExecution> {
  if (!existsSync(databasePath)) {
    return { ok: false, error: `database does not exist: ${databasePath}` };
  }

  try {
    if (/\.(sqlite|db)$/i.test(databasePath)) {
      return { ok: true, rows: await executeSqlite(databasePath, sql) };
    }
    return { ok: true, rows: await executeDuckDb(databasePath, sql) };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function executeMysql(config: MysqlConnectionConfig, sql: string): Promise<SqlExecution> {
  const { createConnection } = await import("mysql2/promise");
  let connection: Awaited<ReturnType<typeof createConnection>> | null = null;
  try {
    connection = await createConnection({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
    });
    const [rows] = await connection.query(stripTrailingSemicolon(sql));
    return { ok: true, rows: rows as QueryRows };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (connection) await connection.end().catch(() => undefined);
  }
}

async function executeDuckDb(databasePath: string, sql: string): Promise<QueryRows> {
  const duckdb = await importDuckDb();
  const instance = await duckdb.DuckDBInstance.create(databasePath);
  const connection = await instance.connect();
  try {
    const result = await connection.run(stripTrailingSemicolon(sql));
    return await result.getRowObjectsJS();
  } finally {
    connection.closeSync();
    instance.closeSync();
  }
}

async function executeSqlite(databasePath: string, sql: string): Promise<QueryRows> {
  const sqlite = await import("bun:sqlite");
  const database = new sqlite.Database(databasePath, { readonly: true });
  try {
    return database.query(stripTrailingSemicolon(sql)).all() as QueryRows;
  } finally {
    database.close();
  }
}

function stripTrailingSemicolon(sql: string): string {
  return sql.trim().replace(/;+\s*$/u, "");
}

function hasOrderBy(sql: string): boolean {
  return /\border\s+by\b/iu.test(sql);
}

function compareResultSets(params: {
  expected: QueryRows;
  actual: QueryRows;
  ordered: boolean;
}): { match: boolean; detail: string } {
  if (params.expected.length !== params.actual.length) {
    return {
      match: false,
      detail: `row count mismatch: expected ${params.expected.length}, got ${params.actual.length}`,
    };
  }

  const expected = params.expected.map(normalizeRow);
  const actual = params.actual.map(normalizeRow);
  const left = params.ordered ? expected : expected.sort(compareStableJson);
  const right = params.ordered ? actual : actual.sort(compareStableJson);

  for (let index = 0; index < left.length; index += 1) {
    if (!valuesEquivalent(left[index], right[index])) {
      return {
        match: false,
        detail: `row mismatch at ${index + 1}`,
      };
    }
  }

  return {
    match: true,
    detail: params.ordered
      ? `ordered result sets match (${left.length} row(s))`
      : `unordered result sets match (${left.length} row(s))`,
  };
}

function normalizeRow(row: Record<string, unknown>): unknown[] {
  return Object.keys(row)
    .sort()
    .map((key) => normalizeCell(row[key]));
}

function normalizeCell(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "string") {
    const numeric = Number(value);
    return value.trim() !== "" && Number.isFinite(numeric) ? numeric : value.trim();
  }
  if (value === null || value === undefined) return null;
  return value;
}

function valuesEquivalent(left: unknown, right: unknown): boolean {
  if (typeof left === "number" && typeof right === "number") {
    return Math.abs(left - right) <= 1e-6;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length &&
      left.every((value, index) => valuesEquivalent(value, right[index]));
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

function compareStableJson(left: unknown, right: unknown): number {
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

function parseDatasetContext(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function metricIdsFromLegacyConfig(config: EvaluationMetricsConfig): string[] {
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

export async function executeResolvedMetrics(params: {
  goldenOutput: string;
  agentOutput: string;
  legacyConfig: EvaluationMetricsConfig;
  artifacts: EvaluationArtifacts;
  example: EvaluationContext["case"];
  session?: EvalSessionEvidence;
  trace?: EvalTraceEvidence;
  judgeClient?: LLMJudgeClient;
}): Promise<MetricResult[]> {
  const metricIds = [...new Set(metricIdsFromLegacyConfig(params.legacyConfig))];
  const registryBacked: MetricResult[] = [];
  const unsupportedByRegistry = new Set<string>();
  const context: EvaluationContext = {
    case: params.example,
    artifacts: params.artifacts,
    datasetContext: parseDatasetContext(params.example.context),
    trace: params.trace,
    session: params.session,
    goldenOutput: params.goldenOutput,
  };

  for (const metricId of metricIds) {
    const definition = MetricRegistry.get(metricId);
    if (!definition) {
      unsupportedByRegistry.add(metricId);
      continue;
    }
    const result = await executeRegistryMetric(definition, context, params.judgeClient);
    if (result) registryBacked.push(result);
  }

  if (unsupportedByRegistry.size === 0) {
    return registryBacked;
  }

  const fallbackConfig: EvaluationMetricsConfig = {
    sql: params.legacyConfig.sql.filter((metric) => unsupportedByRegistry.has(metric)),
    chart: [],
    tool: params.legacyConfig.tool.filter((metric) => unsupportedByRegistry.has(metric)),
    overall: params.legacyConfig.overall.filter((metric) =>
      unsupportedByRegistry.has(metric),
    ),
    span: params.legacyConfig.span.filter((metric) => unsupportedByRegistry.has(metric)),
    trace: params.legacyConfig.trace.filter((metric) => unsupportedByRegistry.has(metric)),
    session: params.legacyConfig.session.filter((metric) =>
      unsupportedByRegistry.has(metric),
    ),
  };

  const chartMetrics = params.legacyConfig.chart.filter((metric) =>
    unsupportedByRegistry.has(metric),
  );

  return [
    ...registryBacked,
    ...(chartMetrics.length > 0
      ? computeChartMetrics(
          params.goldenOutput,
          params.artifacts.chartSpec ?? params.agentOutput,
          chartMetrics,
        )
      : []),
    ...computeAllMetrics({
      goldenOutput: params.goldenOutput,
      agentOutput: params.agentOutput,
      config: fallbackConfig,
      trace: params.trace,
      session: params.session,
    }),
  ];
}
