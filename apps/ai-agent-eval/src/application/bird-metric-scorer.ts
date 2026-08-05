import {
  PASS_THRESHOLD,
  type EvaluationMetricsConfig,
  type MetricResult,
} from "../domain/evaluation";
import type { BirdDatasourceResolverPort } from "../domain/ports/bird-datasource-resolver.port";
import type { QueryRows, SqlExecutorPort } from "../domain/ports/sql-executor.port";
import { sampleExecutionRows } from "./execution-row-sample";

export const BIRD_METRIC_NAMES = new Set([
  "bird_execution_accuracy",
  "bird_valid_efficiency_score",
  "bird_soft_f1",
  "bird_success_rate",
]);

type BirdMetricInput = {
  predictedSql: string;
  groundTruthSql: string;
  question: string;
  databaseId: string;
  sqlitePath: string;
};

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function recordsFromValue(value: unknown, depth = 0): Record<string, unknown>[] {
  if (depth > 4) return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) => recordsFromValue(item, depth + 1));
  }
  const record = objectRecord(value);
  if (!record) return [];
  return [
    record,
    ...["input", "item", "example", "benchmark", "metadata"].flatMap((key) =>
      recordsFromValue(record[key], depth + 1),
    ),
  ];
}

function firstRecordValue(
  records: Record<string, unknown>[],
  keys: string[],
): unknown {
  for (const record of records) {
    for (const key of keys) {
      if (record[key] !== undefined && record[key] !== null) return record[key];
    }
  }
  return undefined;
}

function firstDefined(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined && value !== null);
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function extractSqlCandidate(value: unknown): string {
  if (typeof value === "string") return value;
  const record = objectRecord(value);
  if (!record) return stringify(value);
  return stringify(
    firstDefined(
      record["predictedSql"],
      record["generatedSql"],
      record["sql"],
      record["query"],
      record["generatedOutput"],
      record["output"],
      record["answer"],
    ),
  );
}

function resolveInput(params: {
  candidate: unknown;
  normalizedInput: unknown;
  normalizedCase: unknown;
  expectedOutput: string;
  datasourceResolver: BirdDatasourceResolverPort;
}): BirdMetricInput {
  const inputRecords = recordsFromValue(params.normalizedInput);
  const caseRecords = recordsFromValue(params.normalizedCase);
  const records = [...inputRecords, ...caseRecords];
  const databaseId = stringify(
    firstDefined(
      firstRecordValue(inputRecords, ["databaseId"]),
      firstRecordValue(caseRecords, ["databaseId"]),
      firstRecordValue(records, [
        "databaseId",
        "birdDbId",
        "benchmarkTask",
        "db_id",
      ]),
      "bird",
    ),
  );
  const rawPath = stringify(
    firstDefined(
      firstRecordValue(inputRecords, ["sqlitePath", "datasourcePath"]),
      firstRecordValue(caseRecords, ["sqlitePath", "datasourcePath"]),
      firstRecordValue(records, ["sqlitePath", "datasourcePath"]),
      "",
    ),
  );

  return {
    predictedSql: extractSqlCandidate(params.candidate),
    groundTruthSql: stringify(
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
    ),
    question: stringify(
      firstDefined(
        firstRecordValue(inputRecords, ["question"]),
        firstRecordValue(caseRecords, ["question"]),
        firstRecordValue(records, ["question", "birdQuestion"]),
        "",
      ),
    ),
    databaseId,
    sqlitePath:
      params.datasourceResolver.resolveDatabasePath({
        databaseId,
        rawPath,
      }) ?? "",
  };
}

function selectedBirdMetrics(config: EvaluationMetricsConfig): string[] {
  return [
    ...config.sql,
    ...config.chart,
    ...config.tool,
    ...config.overall,
    ...config.span,
    ...config.trace,
    ...config.session,
  ].filter((metric) => BIRD_METRIC_NAMES.has(metric));
}

function failureMetrics(
  config: EvaluationMetricsConfig,
  detail: string,
): MetricResult[] {
  return selectedBirdMetrics(config).map((metric) => ({
    metric: metric as never,
    category: "trace",
    score: 0,
    passed: false,
    detail,
  }));
}

function scalarFingerprint(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value).trim().toLowerCase();
}

function rowFingerprint(row: Record<string, unknown>): string {
  return JSON.stringify(Object.values(row).map(scalarFingerprint).sort());
}

function exactResultSetMatch(left: QueryRows, right: QueryRows): boolean {
  const leftRows = left.map(rowFingerprint).sort();
  const rightRows = right.map(rowFingerprint).sort();
  return (
    leftRows.length === rightRows.length &&
    leftRows.every((row, index) => row === rightRows[index])
  );
}

function tableCellCounts(rows: QueryRows): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const value of Object.values(row)) {
      const key = scalarFingerprint(value);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function softTableF1(predictedRows: QueryRows, expectedRows: QueryRows): number {
  const predicted = tableCellCounts(predictedRows);
  const expected = tableCellCounts(expectedRows);
  const predictedTotal = [...predicted.values()].reduce(
    (sum, value) => sum + value,
    0,
  );
  const expectedTotal = [...expected.values()].reduce(
    (sum, value) => sum + value,
    0,
  );
  if (predictedTotal === 0 && expectedTotal === 0) return 1;
  if (predictedTotal === 0 || expectedTotal === 0) return 0;

  let overlap = 0;
  for (const [key, expectedCount] of expected.entries()) {
    overlap += Math.min(expectedCount, predicted.get(key) ?? 0);
  }
  const precision = overlap / predictedTotal;
  const recall = overlap / expectedTotal;
  return precision + recall === 0
    ? 0
    : (2 * precision * recall) / (precision + recall);
}

export class BirdMetricScorer {
  constructor(
    private readonly sqlExecutor: SqlExecutorPort,
    private readonly datasourceResolver: BirdDatasourceResolverPort,
  ) {}

  async score(params: {
    config: EvaluationMetricsConfig;
    candidate: unknown;
    normalizedInput: unknown;
    normalizedCase: unknown;
    expectedOutput: string;
  }): Promise<{ metrics: MetricResult[]; context: Record<string, unknown> }> {
    const metrics = selectedBirdMetrics(params.config);
    if (metrics.length === 0) return { metrics: [], context: {} };
    const input = resolveInput({
      ...params,
      datasourceResolver: this.datasourceResolver,
    });
    if (!input.predictedSql.trim()) {
      return {
        metrics: failureMetrics(params.config, "Missing predicted SQL."),
        context: input,
      };
    }
    if (!input.groundTruthSql.trim()) {
      return {
        metrics: failureMetrics(params.config, "Missing ground-truth SQL."),
        context: input,
      };
    }
    if (!input.sqlitePath) {
      return {
        metrics: failureMetrics(
          params.config,
          `Missing BIRD database for ${input.databaseId}.`,
        ),
        context: input,
      };
    }

    const target = { kind: "file" as const, path: input.sqlitePath };
    const executions = await Promise.all([
      this.sqlExecutor.execute(target, input.predictedSql),
      this.sqlExecutor.execute(target, input.groundTruthSql),
    ]).catch((error: unknown) => error);
    if (!Array.isArray(executions)) {
      return {
        metrics: failureMetrics(
          params.config,
          executions instanceof Error ? executions.message : String(executions),
        ),
        context: input,
      };
    }
    const [predicted, expected] = executions;
    if (predicted.ok === false) {
      return {
        metrics: failureMetrics(params.config, predicted.error),
        context: input,
      };
    }
    if (expected.ok === false) {
      return {
        metrics: failureMetrics(params.config, expected.error),
        context: input,
      };
    }

    const exPassed = exactResultSetMatch(predicted.rows, expected.rows);
    const softF1 = softTableF1(predicted.rows, expected.rows);
    const predictedMs = predicted.durationMs ?? 0;
    const expectedMs = expected.durationMs ?? 0;
    const ves = exPassed
      ? Math.min(
          1,
          Math.sqrt(Math.max(1, expectedMs) / Math.max(1, predictedMs)),
        )
      : 0;
    const detail = `question="${input.question.slice(0, 120)}", db=${input.databaseId}, predictedRows=${predicted.rows.length}, expectedRows=${expected.rows.length}, predictedMs=${predictedMs.toFixed(2)}, expectedMs=${expectedMs.toFixed(2)}`;
    const execution = sampleExecutionRows({
      goldenRows: expected.rows,
      predictedRows: predicted.rows,
    });

    return {
      context: {
        ...input,
        databasePath: input.sqlitePath,
        predictedRows: predicted.rows.length,
        expectedRows: expected.rows.length,
        predictedExecutionMs: predictedMs,
        groundTruthExecutionMs: expectedMs,
      },
      metrics: metrics.map((metric) => {
        const score =
          metric === "bird_execution_accuracy" ||
          metric === "bird_success_rate"
            ? exPassed
              ? 1
              : 0
            : metric === "bird_valid_efficiency_score"
              ? ves
              : softF1;
        return {
          metric: metric as never,
          category: "trace" as const,
          score,
          passed: score >= PASS_THRESHOLD,
          detail,
          kind: "score" as const,
          value: metric === "bird_execution_accuracy" ? exPassed : score,
          unit: "ratio" as const,
          ...(metric === "bird_execution_accuracy"
            ? { details: { execution } }
            : {}),
        };
      }),
    };
  }
}
