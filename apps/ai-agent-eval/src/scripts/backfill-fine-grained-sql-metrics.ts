import postgres from "postgres";
import { extractSqlStructureAuto, type SqlStructure } from "../domain/sql/sql-structure";
import { computeSetF1 } from "../domain/sql/set-f1";
import { PASS_THRESHOLD } from "../domain/evaluation";

// One-off, read-mostly backfill: re-scores every stored SQL case (read from
// Postgres) with the four parser-derived F1 metrics (table/column/join/
// predicate) plus the existing execution_accuracy score already recorded.
// Prints an old-vs-new comparison report to stdout — nothing is persisted.

type ResultRow = {
  id: string;
  example_id: string;
  metrics: Array<{ metric: string; score: number }>;
  metadata: Record<string, unknown>;
};

type ExampleRow = {
  id: string;
  golden_output: string;
  metadata: Record<string, unknown>;
};

type FineGrainedFields = Exclude<keyof SqlStructure, never>;

const F1_FIELDS: Array<{ metric: string; field: FineGrainedFields }> = [
  { metric: "table_retrieval_f1", field: "tables" },
  { metric: "column_mapping_f1", field: "columns" },
  { metric: "join_key_f1", field: "joinKeys" },
  { metric: "predicate_f1", field: "predicates" },
];

type CaseReport = {
  exampleId: string;
  oldScore: number;
  oldPassed: boolean;
  newScore: number;
  newPassed: boolean;
  metrics: Record<string, number>;
};

type SkipReason = "missingSql" | "parseError";

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function goldenSqlFrom(example: ExampleRow): string | null {
  const metadata = example.metadata ?? {};
  return asNonEmptyString(
    metadata["spiderGoldenSql"] ??
      metadata["birdGoldenSql"] ??
      metadata["birdGroundTruthSql"] ??
      metadata["wikiSqlGoldenSql"] ??
      metadata["spider2LiteGoldenSql"] ??
      example.golden_output,
  );
}

function predictedSqlFrom(result: ResultRow): string | null {
  const artifacts = result.metadata?.["artifacts"] as
    | { sql?: unknown }
    | undefined;
  return asNonEmptyString(artifacts?.sql);
}

function scoreCase(
  result: ResultRow,
  example: ExampleRow,
): { report: CaseReport } | { skipped: SkipReason; exampleId: string } {
  const goldenSql = goldenSqlFrom(example);
  const predictedSql = predictedSqlFrom(result);
  if (!goldenSql || !predictedSql) {
    return { skipped: "missingSql", exampleId: result.example_id };
  }

  let golden: SqlStructure;
  let predicted: SqlStructure;
  try {
    golden = extractSqlStructureAuto(goldenSql);
    predicted = extractSqlStructureAuto(predictedSql);
  } catch {
    return { skipped: "parseError", exampleId: result.example_id };
  }

  const oldScore =
    result.metrics.length === 0
      ? 0
      : result.metrics.reduce((sum, metric) => sum + metric.score, 0) /
        result.metrics.length;
  const executionAccuracy =
    result.metrics.find((metric) => metric.metric === "execution_accuracy")
      ?.score ?? 0;

  const metrics: Record<string, number> = { execution_accuracy: executionAccuracy };
  for (const { metric, field } of F1_FIELDS) {
    metrics[metric] = computeSetF1(predicted[field], golden[field]).f1;
  }

  const newScore =
    Object.values(metrics).reduce((sum, value) => sum + value, 0) / Object.keys(metrics).length;

  return {
    report: {
      exampleId: result.example_id,
      oldScore,
      oldPassed: oldScore >= PASS_THRESHOLD,
      newScore,
      newPassed: newScore >= PASS_THRESHOLD,
      metrics,
    },
  };
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function backfillRun(sql: postgres.Sql, runId: string): Promise<void> {
  const results = await sql<ResultRow[]>`
    SELECT id, example_id, metrics, metadata
    FROM eval_results
    WHERE run_id = ${runId}
  `;
  if (results.length === 0) {
    console.log(`[backfill-fine-grained-sql-metrics] ${runId}: no results, skipping run.`);
    return;
  }

  const exampleIds = results.map((result) => result.example_id);
  const examples = await sql<ExampleRow[]>`
    SELECT id, golden_output, metadata
    FROM eval_dataset_examples
    WHERE id IN ${sql(exampleIds)}
  `;
  const exampleById = new Map(examples.map((example) => [example.id, example]));

  const reports: CaseReport[] = [];
  const skipped: Record<SkipReason, string[]> = { missingSql: [], parseError: [] };

  for (const result of results) {
    const example = exampleById.get(result.example_id);
    if (!example) {
      skipped.missingSql.push(result.example_id);
      continue;
    }
    const outcome = scoreCase(result, example);
    if ("skipped" in outcome) {
      skipped[outcome.skipped].push(outcome.exampleId);
      continue;
    }
    reports.push(outcome.report);
  }

  if (reports.length === 0) {
    console.log(
      `[backfill-fine-grained-sql-metrics] ${runId}: 0/${results.length} cases had both golden+predicted SQL, skipping run.`,
    );
    return;
  }

  const failToPass = reports.filter((r) => !r.oldPassed && r.newPassed).map((r) => r.exampleId);
  const passToFail = reports.filter((r) => r.oldPassed && !r.newPassed).map((r) => r.exampleId);

  const perMetricAverage: Record<string, number> = {};
  for (const key of ["execution_accuracy", ...F1_FIELDS.map((f) => f.metric)]) {
    perMetricAverage[key] = average(reports.map((r) => r.metrics[key] ?? 0));
  }

  const oldPack = {
    averageScore: average(reports.map((r) => r.oldScore)),
    passRate: average(reports.map((r) => (r.oldPassed ? 1 : 0))),
  };
  const newPack = {
    averageScore: average(reports.map((r) => r.newScore)),
    passRate: average(reports.map((r) => (r.newPassed ? 1 : 0))),
  };

  console.log(
    `[backfill-fine-grained-sql-metrics] ${runId}: scored ${reports.length}/${results.length} ` +
      `(skipped ${skipped.missingSql.length} missing SQL, ${skipped.parseError.length} parse errors). ` +
      `old avg ${oldPack.averageScore.toFixed(4)} (pass ${(oldPack.passRate * 100).toFixed(1)}%) -> ` +
      `new avg ${newPack.averageScore.toFixed(4)} (pass ${(newPack.passRate * 100).toFixed(1)}%)`,
  );
  console.log("  per-metric averages:");
  for (const [metric, value] of Object.entries(perMetricAverage)) {
    console.log(`    ${metric.padEnd(20)} ${value.toFixed(4)}`);
  }
  console.log(
    `  flips: ${failToPass.length} fail->pass, ${passToFail.length} pass->fail` +
      (skipped.parseError.length > 0
        ? `\n  parse errors: ${skipped.parseError.join(", ")}`
        : ""),
  );
}

async function listRunIds(sql: postgres.Sql): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`SELECT id FROM eval_runs ORDER BY created_at DESC`;
  return rows.map((row) => row.id);
}

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const sql = postgres(databaseUrl);

  try {
    const runId = process.argv[2];
    const runIds = runId ? [runId] : await listRunIds(sql);
    console.log(
      `[backfill-fine-grained-sql-metrics] Scanning ${runIds.length} run(s)${runId ? "" : " from eval_runs"}.`,
    );

    for (const id of runIds) {
      await backfillRun(sql, id);
    }
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error("[backfill-fine-grained-sql-metrics] Failed:", error);
  process.exit(1);
});
