import { toJsonValue } from "./postgres-helpers";
import type postgres from "postgres";

export type SavedTraceEval = {
  traceId: string;
  savedAt: string;
  metrics: Array<{
    metric: string;
    category: string;
    score: number;
    passed: boolean;
    detail?: string;
  }>;
  score: number;
  passed: boolean;
  agentOutput: string;
  goldenOutput: string;
  inputPreview: string;
  error?: string;
};

type TraceEvalRow = {
  trace_id: string;
  metrics: SavedTraceEval["metrics"];
  score: number;
  passed: boolean;
  agent_output: string;
  golden_output: string;
  input_preview: string;
  error: string | null;
  saved_at: Date;
};

function rowToSaved(row: TraceEvalRow): SavedTraceEval {
  return {
    traceId: row.trace_id,
    savedAt: row.saved_at.toISOString(),
    metrics: row.metrics ?? [],
    score: row.score,
    passed: row.passed,
    agentOutput: row.agent_output,
    goldenOutput: row.golden_output,
    inputPreview: row.input_preview,
    error: row.error ?? undefined,
  };
}

export class TraceEvalStore {
  constructor(private readonly sql: postgres.Sql) {}

  async save(result: SavedTraceEval): Promise<void> {
    const savedAt = new Date().toISOString();

    await this.sql`
      INSERT INTO trace_evals (
        trace_id, metrics, score, passed, agent_output, golden_output,
        input_preview, error, saved_at
      ) VALUES (
        ${result.traceId},
        ${this.sql.json(toJsonValue(result.metrics))},
        ${result.score},
        ${result.passed},
        ${result.agentOutput},
        ${result.goldenOutput},
        ${result.inputPreview},
        ${result.error ?? null},
        ${savedAt}
      )
      ON CONFLICT (trace_id) DO UPDATE SET
        metrics = EXCLUDED.metrics,
        score = EXCLUDED.score,
        passed = EXCLUDED.passed,
        agent_output = EXCLUDED.agent_output,
        golden_output = EXCLUDED.golden_output,
        input_preview = EXCLUDED.input_preview,
        error = EXCLUDED.error,
        saved_at = EXCLUDED.saved_at
    `;
  }

  async load(traceId: string): Promise<SavedTraceEval | null> {
    const [row] = await this.sql<TraceEvalRow[]>`
      SELECT * FROM trace_evals WHERE trace_id = ${traceId} LIMIT 1
    `;
    return row ? rowToSaved(row) : null;
  }
}
