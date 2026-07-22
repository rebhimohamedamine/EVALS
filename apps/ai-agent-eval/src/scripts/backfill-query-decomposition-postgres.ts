import postgres from "postgres";
import type { DatasetExample, MetricResult } from "../domain/evaluation";
import { EMPTY_METRICS_CONFIG } from "../domain/evaluation";
import { executeResolvedMetrics } from "../application/metric-router";
import { createProjectLLMJudgeClient } from "../infrastructure/adapters/project-llm-judge-client.factory";
import { LLMJudgeIntegrationStore } from "../infrastructure/persistence/llm-judge-integration.store";

// One-off backfill: adds query_decomposition_score (LLM-judged) to eval_results
// rows for specific already-completed runs, given by run id. Unlike
// backfill-sql-fine-grained-metrics-postgres.ts this is per-run, not
// per-dataset — BIRD/Spider datasets accumulate many stale/partial reruns,
// and this metric is expensive (an LLM judge call per row, plus a second
// generation call for any row with no author-annotated subSqlSteps — which
// is every BIRD/Spider row today). Point it at the specific run(s) you
// actually want scored.
// Idempotent: skips any row that already has the metric, so it's safe to
// re-run (e.g. to pick up rows a previous interrupted pass missed).
// Set LIMIT=20 to sample a few rows per run before committing to a full run.
// Set DRY_RUN=1 to log without writing.

type ResultRow = {
  id: string;
  run_id: string;
  metrics: MetricResult[];
  metadata: Record<string, unknown> | null;
  example_metadata: Record<string, unknown> | null;
  example_input: string;
  golden_output: string;
};

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    console.error("[backfill-query-decomposition] DATABASE_URL is required.");
    process.exit(1);
  }
  const runIds = process.argv.slice(2);
  if (runIds.length === 0) {
    console.error(
      "[backfill-query-decomposition] Usage: bun run src/scripts/backfill-query-decomposition-postgres.ts <runId> [runId...]",
    );
    process.exit(1);
  }

  const limitPerRun = process.env["LIMIT"] ? Number(process.env["LIMIT"]) : null;
  const dryRun = Boolean(process.env["DRY_RUN"]);

  const sql = postgres(databaseUrl);
  const llmJudgeIntegrationStore = new LLMJudgeIntegrationStore(sql);
  const counters = {
    updated: 0,
    skippedAlreadyDone: 0,
    skippedMissingInputs: 0,
    failed: 0,
    generatedSteps: 0,
    annotatedSteps: 0,
  };
  const scores: number[] = [];

  try {
    for (const runId of runIds) {
      const runRows = await sql<Array<{ project_id: string; dataset_name: string }>>`
        SELECT d.project_id, d.name AS dataset_name
        FROM eval_runs r
        JOIN eval_datasets d ON d.id = r.dataset_id
        WHERE r.id = ${runId}
      `;
      const run = runRows[0];
      if (!run) {
        console.error(`[backfill-query-decomposition] Run ${runId} not found, skipping.`);
        continue;
      }

      const judgeClient = await createProjectLLMJudgeClient(llmJudgeIntegrationStore, run.project_id);

      const rows = await sql<ResultRow[]>`
        SELECT r.id, r.run_id, r.metrics, r.metadata,
               e.metadata AS example_metadata, e.input AS example_input, e.golden_output
        FROM eval_results r
        JOIN eval_dataset_examples e ON e.id = r.example_id
        WHERE r.run_id = ${runId}
        ORDER BY r.id
        ${limitPerRun ? sql`LIMIT ${limitPerRun}` : sql``}
      `;

      console.log(
        `[backfill-query-decomposition] Run ${runId} (${run.dataset_name}, project ${run.project_id}): scanning ${rows.length} result row(s).`,
      );

      let processed = 0;
      for (const row of rows) {
        const metrics = Array.isArray(row.metrics) ? row.metrics : [];
        if (metrics.some((metric) => metric.metric === "query_decomposition_score")) {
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

        if (!predictedSql) {
          counters.skippedMissingInputs += 1;
          processed += 1;
          continue;
        }

        try {
          const results = await executeResolvedMetrics({
            goldenOutput: row.golden_output,
            agentOutput: predictedSql,
            legacyConfig: { ...EMPTY_METRICS_CONFIG, sql: ["query_decomposition_score"] },
            artifacts: { rawResponse: predictedSql, sql: predictedSql },
            example: {
              input: row.example_input,
              metadata: exampleMetadata,
            } as unknown as DatasetExample,
            judgeClient,
          });

          const scored = results.find((m) => m.metric === "query_decomposition_score");
          if (!scored) {
            // Neither annotated nor generatable steps (e.g. golden SQL missing) — not applicable.
            processed += 1;
            continue;
          }

          scores.push(scored.score);
          if (scored.labels?.["steps_source"] === "generated") counters.generatedSteps += 1;
          if (scored.labels?.["steps_source"] === "annotated") counters.annotatedSteps += 1;

          const nextMetrics = [...metrics, scored];

          if (dryRun) {
            if (counters.updated < 5) {
              console.log(
                `[backfill-query-decomposition] DRY RUN would update ${row.id}: score=${scored.score.toFixed(3)} source=${scored.labels?.["steps_source"]} detail=${scored.detail}`,
              );
            }
          } else {
            await sql`UPDATE eval_results SET metrics = ${sql.json(nextMetrics)}, updated_at = now() WHERE id = ${row.id}`;
          }
          counters.updated += 1;
        } catch (error) {
          counters.failed += 1;
          console.error(
            `[backfill-query-decomposition] Failed on ${row.id}:`,
            error instanceof Error ? error.message : error,
          );
        }

        processed += 1;
        if (processed % 50 === 0) {
          console.log(
            `[backfill-query-decomposition] Processed ${processed}/${rows.length} for run ${runId}...`,
            counters,
          );
        }
      }
    }

    const avgScore =
      scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    console.log("[backfill-query-decomposition] Done.", {
      ...counters,
      averageScore: avgScore === null ? null : Number(avgScore.toFixed(3)),
    });
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[backfill-query-decomposition] Failed:", err);
  process.exit(1);
});
