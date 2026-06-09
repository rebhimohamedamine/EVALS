import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  PASS_THRESHOLD,
  computeAllMetrics,
  computeChartMetrics,
  type EvalSessionEvidence,
  type EvalTraceEvidence,
  type EvaluationMetricsConfig,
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

type QueryRows = Array<Record<string, unknown>>;
type SqlExecution =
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

function isReadOnlySql(sql: string): boolean {
  return /^(select|with)\b/i.test(sql.trim());
}

function sqlCandidate(artifacts: EvaluationArtifacts, fallback: string): string {
  return artifacts.sql?.trim() || fallback.trim();
}

function buildMetricResult(
  metric: MetricDefinition,
  score: number,
  detail?: string,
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
  };
}

async function executeRegistryMetric(
  definition: MetricDefinition,
  context: EvaluationContext,
): Promise<MetricResult> {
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
    case "faithfulness": {
      const overlap = keywordOverlap(context.goldenOutput, finalAnswer);
      const sim = similarity(normalize(context.goldenOutput), normalize(finalAnswer));
      const contextSignal = context.datasetContext
        ? keywordOverlap(JSON.stringify(context.datasetContext), finalAnswer)
        : overlap;
      const score = Math.max(0, Math.min(1, sim * 0.45 + overlap * 0.35 + contextSignal * 0.2));
      return buildMetricResult(
        definition,
        score,
        `similarity=${sim.toFixed(2)} overlap=${overlap.toFixed(2)} context=${contextSignal.toFixed(2)}`,
      );
    }
    default:
      return buildMetricResult(definition, 0, "Unsupported registry metric");
  }
}

function resolveGoldenSql(context: EvaluationContext): string {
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

function resolveDatabasePath(context: EvaluationContext): string | null {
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

  const databasePath = resolveDatabasePath(context);
  if (!databasePath) {
    return buildMetricResult(definition, 0, "missing datasource path");
  }

  const execution = await executeSql(databasePath, candidateSql);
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

  const databasePath = resolveDatabasePath(context);
  if (!databasePath) {
    return buildMetricResult(definition, 0, "missing datasource path");
  }

  const [golden, predicted] = await Promise.all([
    executeSql(databasePath, goldenSql),
    executeSql(databasePath, candidateSql),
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
  return buildMetricResult(definition, comparison.match ? 1 : 0, comparison.detail);
}

async function executeSql(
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
    registryBacked.push(await executeRegistryMetric(definition, context));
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
