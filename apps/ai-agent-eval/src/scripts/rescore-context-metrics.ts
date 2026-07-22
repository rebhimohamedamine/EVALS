/**
 * One-off backfill: re-score faithfulness/hallucination_rate for already-persisted
 * eval_results rows that were judged with no source context (context_used was
 * always empty because the uploading client never set example.context /
 * trace.metadata.context — see score-llm-metrics.ts buildPayload()). Does NOT
 * touch agent_output, does NOT re-run the other metrics, does NOT re-generate
 * content or re-create the run — it re-judges just these two metrics against a
 * real context document and overwrites only their entries in the stored
 * `metrics` JSONB array, in place. Idempotent to run twice (it just re-judges
 * again with fresh judge calls; nothing is skipped based on prior state).
 *
 * Usage:
 *   DATABASE_URL=... bun run src/scripts/rescore-context-metrics.ts <context-file> [agentVersion]
 *
 * agentVersion defaults to "deepseek-v4-flash". Pass "*" to rescore every run
 * regardless of agentVersion.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import type { MetricResult } from "../domain/evaluation";
import {
  createLLMJudgeClient,
  isLLMJudgeClientConfigured,
} from "../infrastructure/adapters/llm-judge-client.adapter";
import {
  JUDGE_REQUIRED_DETAIL,
  scoreLlmJudgedMetrics,
} from "../application/use-cases/score-llm-metrics";

const RESCORE_METRIC_NAMES = new Set(["faithfulness", "hallucination_rate"]);

type ResultRow = {
  id: string;
  run_id: string;
  example_id: string;
  agent_output: string;
  metrics: MetricResult[];
  input: string;
  golden_output: string;
};

async function main() {
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) {
    console.error("[rescore-context-metrics] DATABASE_URL is required.");
    process.exit(1);
  }
  const contextPath = process.argv[2];
  if (!contextPath) {
    console.error(
      "[rescore-context-metrics] Usage: bun run rescore-context-metrics.ts <context-file> [agentVersion]",
    );
    process.exit(1);
  }
  const agentVersion = process.argv[3] ?? "deepseek-v4-flash";
  const onlyResultId = process.argv[4]; // optional: smoke-test a single row first
  const contextText = readFileSync(contextPath, "utf-8");

  if (!isLLMJudgeClientConfigured()) {
    console.error(
      "[rescore-context-metrics] No LLM judge configured (AGENT_PROVIDER/DEFAULT_MODEL/OLLAMA_API_KEY).",
    );
    process.exit(1);
  }
  const judgeClient = createLLMJudgeClient();

  const sql = postgres(databaseUrl);
  try {
    const rows =
      agentVersion === "*"
        ? await sql<ResultRow[]>`
            SELECT r.id, r.run_id, r.example_id, r.agent_output, r.metrics,
                   e.input, e.golden_output
            FROM eval_results r
            JOIN eval_dataset_examples e ON e.id = r.example_id
            ORDER BY r.run_id, r.id
          `
        : await sql<ResultRow[]>`
            SELECT r.id, r.run_id, r.example_id, r.agent_output, r.metrics,
                   e.input, e.golden_output
            FROM eval_results r
            JOIN eval_dataset_examples e ON e.id = r.example_id
            JOIN eval_runs run ON run.id = r.run_id
            WHERE run.agent_version = ${agentVersion}
            ORDER BY r.run_id, r.id
          `;

    const targetRows = onlyResultId ? rows.filter((row) => row.id === onlyResultId) : rows;
    console.log(
      `[rescore-context-metrics] Found ${rows.length} result row(s)${agentVersion === "*" ? "" : ` for agentVersion=${agentVersion}`}${onlyResultId ? `, filtered to 1 (${onlyResultId})` : ""}.`,
    );

    let updated = 0;
    let skipped = 0;
    for (const row of targetRows) {
      const metrics = Array.isArray(row.metrics) ? row.metrics : [];
      const primed = metrics.map((metric) =>
        RESCORE_METRIC_NAMES.has(metric.metric)
          ? { ...metric, detail: JUDGE_REQUIRED_DETAIL }
          : metric,
      );
      if (!primed.some((metric) => RESCORE_METRIC_NAMES.has(metric.metric))) {
        skipped += 1;
        continue;
      }

      const rescored = await scoreLlmJudgedMetrics({
        metrics: primed,
        judgeClient,
        example: {
          id: row.example_id,
          input: row.input,
          context: contextText,
          goldenOutput: row.golden_output,
        },
        goldenOutput: row.golden_output,
        agentOutput: row.agent_output,
      });

      await sql`UPDATE eval_results SET metrics = ${sql.json(rescored)}, updated_at = now() WHERE id = ${row.id}`;
      updated += 1;
      console.log(`[rescore-context-metrics] Updated ${row.id} (${updated}/${targetRows.length}).`);
    }
    console.log(
      `[rescore-context-metrics] Done. Updated ${updated}, skipped ${skipped} (no faithfulness/hallucination_rate metric present).`,
    );
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[rescore-context-metrics] Failed:", err);
  process.exit(1);
});
