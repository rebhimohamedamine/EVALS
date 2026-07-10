import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getDataDir } from "./json-file-store";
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

function traceEvalDir(): string {
  return join(getDataDir(), "traces", "trace-evals");
}

function legacyTraceEvalDir(): string {
  return join(getDataDir(), "trace-evals");
}

function evalFilePath(traceId: string): string {
  const safe = traceId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return join(traceEvalDir(), `${safe}.json`);
}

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
  constructor(private readonly sql?: postgres.Sql) {}

  async save(result: SavedTraceEval): Promise<void> {
    const savedAt = new Date().toISOString();
    const payload = { ...result, savedAt };

    if (!this.sql) {
      const dir = traceEvalDir();
      if (!existsSync(dir)) {
        await mkdir(dir, { recursive: true });
      }
      await writeFile(evalFilePath(result.traceId), JSON.stringify(payload, null, 2), "utf8");
      return;
    }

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
    if (!this.sql) {
      const path = evalFilePath(traceId);
      const legacyPath = join(
        legacyTraceEvalDir(),
        `${traceId.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
      );
      const readablePath = existsSync(path) ? path : legacyPath;
      if (!existsSync(readablePath)) return null;
      try {
        const raw = await readFile(readablePath, "utf8");
        return JSON.parse(raw) as SavedTraceEval;
      } catch {
        return null;
      }
    }

    const [row] = await this.sql<TraceEvalRow[]>`
      SELECT * FROM trace_evals WHERE trace_id = ${traceId} LIMIT 1
    `;
    return row ? rowToSaved(row) : null;
  }
}

export async function saveTraceEval(
  result: SavedTraceEval,
  sql?: postgres.Sql,
): Promise<void> {
  return new TraceEvalStore(sql).save(result);
}

export async function loadTraceEval(
  traceId: string,
  sql?: postgres.Sql,
): Promise<SavedTraceEval | null> {
  return new TraceEvalStore(sql).load(traceId);
}
