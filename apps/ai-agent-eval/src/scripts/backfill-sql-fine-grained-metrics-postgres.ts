import postgres from "postgres";
import type { DatasetExample, MetricResult, SqlMetricName } from "../domain/evaluation";
import { PASS_THRESHOLD } from "../domain/evaluation";
import type { EvaluationContext } from "../domain/eval-architecture";
import { resolveGoldenSql } from "../application/metric-router";
import { extractSqlStructureAuto, type SqlStructure } from "../domain/sql/sql-structure";
import { computeSetF1 } from "../domain/sql/set-f1";

// One-off backfill: adds the four parser-derived F1 metrics from the
// "sql-fine-grained" pack (table/column/join/predicate) to eval_results rows
// that were scored under the old "sql" pack, which never computed them.
// execution_accuracy is left untouched (already correct and shared by both
// packs). query_decomposition_score is NOT backfilled here — it's
// LLM-judged and needs subSqlSteps annotations historical cases don't have.
// Idempotent: skips any row that already has all four metric names, so it's
// safe to re-run (e.g. after a rerun adds fresh rows to the same dataset).
const F1_METRICS: Array<{
  id: SqlMetricName;
  field: keyof SqlStructure;
  label: string;
}> = [
  { id: "table_retrieval_f1", field: "tables", label: "tables" },
  { id: "column_mapping_f1", field: "columns", label: "columns" },
  { id: "join_key_f1", field: "joinKeys", label: "join keys" },
  { id: "domain_knowledge_f1", field: "predicates", label: "predicates" },
];

type ResultRow = {
  id: string;
  run_id: string;
  metrics: MetricResult[];
  metadata: Record<string, unknown> | null;
  example_metadata: Record<string, unknown> | null;
  golden_output: string;
};

function buildF1Result(
  id: SqlMetricName,
  field: keyof SqlStructure,
  label: string,
  predicted: SqlStructure,
  golden: SqlStructure,
): MetricResult {
  const result = computeSetF1(predicted[field], golden[field]);
  return {
    metric: id,
    category: "sql",
    score: result.f1,
    passed: result.f1 >= PASS_THRESHOLD,
    detail: `${label}: precision=${result.precision.toFixed(2)} recall=${result.recall.toFixed(2)}`,
    details: {
      truePositives: result.truePositives,
      predictedOnly: result.predictedOnly,
      goldOnly: result.goldOnly,
    },
  };
}

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    console.error("[backfill-sql-fine-grained-metrics] DATABASE_URL is required.");
    process.exit(1);
  }
  const datasetIds = process.argv.slice(2);
  if (datasetIds.length === 0) {
    console.error(
      "[backfill-sql-fine-grained-metrics] Usage: bun run src/scripts/backfill-sql-fine-grained-metrics-postgres.ts <datasetId> [datasetId...]",
    );
    process.exit(1);
  }

  const sql = postgres(databaseUrl);
  const counters = {
    updated: 0,
    skippedAlreadyDone: 0,
    skippedMissingInputs: 0,
    skippedParseError: 0,
  };

  try {
    const rows = await sql<ResultRow[]>`
      SELECT r.id, r.run_id, r.metrics, r.metadata,
             e.metadata AS example_metadata, e.golden_output
      FROM eval_results r
      JOIN eval_runs run ON run.id = r.run_id
      JOIN eval_dataset_examples e ON e.id = r.example_id
      WHERE run.dataset_id = ANY(${datasetIds})
    `;

    console.log(
      `[backfill-sql-fine-grained-metrics] Scanning ${rows.length} result row(s) across ${datasetIds.length} dataset(s).`,
    );

    let processed = 0;
    for (const row of rows) {
      const metrics = Array.isArray(row.metrics) ? row.metrics : [];
      const existingNames = new Set(metrics.map((metric) => metric.metric));
      if (F1_METRICS.every((f1) => existingNames.has(f1.id))) {
        counters.skippedAlreadyDone += 1;
        processed += 1;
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
        (typeof resultMetadata["predictedSql"] === "string"
          ? resultMetadata["predictedSql"]
          : "");

      const context: EvaluationContext = {
        case: { metadata: exampleMetadata } as unknown as DatasetExample,
        artifacts: { rawResponse: "" },
        goldenOutput: row.golden_output,
      };
      const goldenSql = resolveGoldenSql(context);

      if (!predictedSql || !goldenSql) {
        counters.skippedMissingInputs += 1;
        processed += 1;
        continue;
      }

      let goldenStructure: SqlStructure;
      let predictedStructure: SqlStructure;
      try {
        goldenStructure = extractSqlStructureAuto(goldenSql);
        predictedStructure = extractSqlStructureAuto(predictedSql);
      } catch {
        counters.skippedParseError += 1;
        processed += 1;
        continue;
      }

      const newMetrics = F1_METRICS.filter((f1) => !existingNames.has(f1.id)).map((f1) =>
        buildF1Result(f1.id, f1.field, f1.label, predictedStructure, goldenStructure),
      );
      const nextMetrics = [...metrics, ...newMetrics];

      if (process.env["DRY_RUN"]) {
        if (counters.updated < 3) {
          console.log(
            `[backfill-sql-fine-grained-metrics] DRY RUN would update ${row.id}:`,
            newMetrics.map((m) => `${m.metric}=${m.score.toFixed(3)}`),
          );
        }
      } else {
        await sql`UPDATE eval_results SET metrics = ${sql.json(nextMetrics)}, updated_at = now() WHERE id = ${row.id}`;
      }
      counters.updated += 1;

      processed += 1;
      if (processed % 200 === 0) {
        console.log(
          `[backfill-sql-fine-grained-metrics] Processed ${processed}/${rows.length}...`,
          counters,
        );
      }
    }

    console.log("[backfill-sql-fine-grained-metrics] Done.", counters);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[backfill-sql-fine-grained-metrics] Failed:", err);
  process.exit(1);
});
