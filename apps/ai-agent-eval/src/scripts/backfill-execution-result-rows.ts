import postgres from "postgres";
import type { DatasetExample, MetricResult } from "../domain/evaluation";
import type { EvaluationContext } from "../domain/eval-architecture";
import {
  isReadOnlySql,
  resolveDatabasePath,
  resolveGoldenSql,
  resolveMysqlConnection,
} from "../application/metric-router";
import { executeMysql, executeSql } from "../infrastructure/sql/composite-sql-executor.adapter";
import { sampleExecutionRows } from "../application/execution-row-sample";

// One-off backfill for eval_results whose execution_accuracy /
// bird_execution_accuracy metrics predate row-sample capture (see
// scoreExecutionAccuracy / computeBirdMetrics). Re-derives goldenSql /
// predictedSql / datasource from already-persisted eval_dataset_examples +
// eval_results metadata and re-executes both statements exactly like live
// scoring does. Idempotent: skips any metric that already carries
// details.execution, so it's safe to re-run for newly-completed runs later.
const EXECUTION_METRIC_NAMES = new Set(["execution_accuracy", "bird_execution_accuracy"]);

// bun:sqlite executes synchronously, so a pathologically expensive query
// blocks the whole script with no way to time it out in-process. Known
// offenders get skipped explicitly (and logged) rather than hanging the run:
// - 7d323bd5-86a0-4739-9e1c-8791b4d1290a (european_football_2): predicted SQL
//   self-joins a CTE built from a 22-way OR join against ~26k Match rows,
//   which SQLite can't use indexes for — effectively never finishes.
const SKIP_RESULT_IDS = new Set(["7d323bd5-86a0-4739-9e1c-8791b4d1290a"]);

type ResultRow = {
  id: string;
  run_id: string;
  metrics: MetricResult[];
  metadata: Record<string, unknown> | null;
  example_metadata: Record<string, unknown> | null;
  golden_output: string;
};

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    console.error("[backfill-execution-result-rows] DATABASE_URL is required.");
    process.exit(1);
  }
  const runId = process.argv[2];

  const sql = postgres(databaseUrl);
  const counters = {
    updated: 0,
    skippedAlreadyDone: 0,
    skippedMissingInputs: 0,
    skippedKnownSlow: 0,
    executionFailed: 0,
    failed: 0,
  };

  try {
    const rows = runId
      ? await sql<ResultRow[]>`
          SELECT r.id, r.run_id, r.metrics, r.metadata,
                 e.metadata AS example_metadata, e.golden_output
          FROM eval_results r
          JOIN eval_dataset_examples e ON e.id = r.example_id
          WHERE r.run_id = ${runId}
        `
      : await sql<ResultRow[]>`
          SELECT r.id, r.run_id, r.metrics, r.metadata,
                 e.metadata AS example_metadata, e.golden_output
          FROM eval_results r
          JOIN eval_dataset_examples e ON e.id = r.example_id
        `;

    console.log(
      `[backfill-execution-result-rows] Scanning ${rows.length} result row(s)${runId ? ` for run ${runId}` : ""}.`,
    );

    let processed = 0;
    for (const row of rows) {
      const metrics = Array.isArray(row.metrics) ? row.metrics : [];
      const nextMetrics: MetricResult[] = [];
      let changed = false;

      for (const metric of metrics) {
        const isExecutionMetric = EXECUTION_METRIC_NAMES.has(metric.metric);
        if (!isExecutionMetric || metric.details?.["execution"]) {
          if (isExecutionMetric) counters.skippedAlreadyDone += 1;
          nextMetrics.push(metric);
          continue;
        }
        if (SKIP_RESULT_IDS.has(row.id)) {
          counters.skippedKnownSlow += 1;
          console.log(`[backfill-execution-result-rows] Skipping known-slow result ${row.id}.`);
          nextMetrics.push(metric);
          continue;
        }

        const resultMetadata = row.metadata ?? {};
        const exampleMetadata = row.example_metadata ?? {};
        const artifacts =
          resultMetadata["artifacts"] && typeof resultMetadata["artifacts"] === "object"
            ? (resultMetadata["artifacts"] as Record<string, unknown>)
            : {};
        const predictedSql =
          (typeof artifacts["sql"] === "string" ? artifacts["sql"] : null) ??
          (typeof resultMetadata["predictedSql"] === "string" ? resultMetadata["predictedSql"] : "");

        const context: EvaluationContext = {
          case: { metadata: exampleMetadata } as unknown as DatasetExample,
          artifacts: { rawResponse: "" },
          goldenOutput: row.golden_output,
        };
        const goldenSql = resolveGoldenSql(context);

        if (
          !predictedSql ||
          !goldenSql ||
          !isReadOnlySql(predictedSql) ||
          !isReadOnlySql(goldenSql)
        ) {
          counters.skippedMissingInputs += 1;
          nextMetrics.push(metric);
          continue;
        }

        const mysqlConnection = resolveMysqlConnection(context);
        const databasePath = mysqlConnection ? null : resolveDatabasePath(context);
        if (!mysqlConnection && !databasePath) {
          counters.skippedMissingInputs += 1;
          nextMetrics.push(metric);
          continue;
        }

        try {
          const [golden, predicted] = await Promise.all([
            mysqlConnection
              ? executeMysql(mysqlConnection, goldenSql)
              : executeSql(databasePath!, goldenSql),
            mysqlConnection
              ? executeMysql(mysqlConnection, predictedSql)
              : executeSql(databasePath!, predictedSql),
          ]);
          if (golden.ok === false || predicted.ok === false) {
            counters.executionFailed += 1;
            nextMetrics.push(metric);
            continue;
          }

          const sample = sampleExecutionRows({
            goldenRows: golden.rows,
            predictedRows: predicted.rows,
            recomputed: mysqlConnection !== null,
          });
          nextMetrics.push({
            ...metric,
            details: { ...(metric.details ?? {}), execution: sample },
          });
          changed = true;
        } catch (error) {
          counters.failed += 1;
          console.error(
            `[backfill-execution-result-rows] Failed on result ${row.id} metric ${metric.metric}:`,
            error,
          );
          nextMetrics.push(metric);
        }
      }

      if (changed) {
        await sql`UPDATE eval_results SET metrics = ${sql.json(nextMetrics)}, updated_at = now() WHERE id = ${row.id}`;
        counters.updated += 1;
      }

      processed += 1;
      if (processed % 200 === 0) {
        console.log(`[backfill-execution-result-rows] Processed ${processed}/${rows.length}...`, counters);
      }
    }

    console.log("[backfill-execution-result-rows] Done.", counters);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[backfill-execution-result-rows] Failed:", err);
  process.exit(1);
});
