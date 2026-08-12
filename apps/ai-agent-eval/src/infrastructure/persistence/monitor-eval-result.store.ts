import type { MonitorEvalResult, MonitorId } from "../../domain/monitor";
import { toJsonValue } from "./postgres-helpers";
import type postgres from "postgres";

type ResultRow = {
  id: string;
  monitor_id: string;
  project_id: string;
  trace_id: string;
  run_id: string;
  score: number;
  passed: boolean;
  metrics: MonitorEvalResult["metrics"];
  created_at: Date;
};

function rowToResult(row: ResultRow): MonitorEvalResult {
  return {
    id: row.id,
    monitorId: row.monitor_id as MonitorId,
    projectId: row.project_id,
    traceId: row.trace_id,
    runId: row.run_id,
    score: row.score,
    passed: row.passed,
    metrics: row.metrics,
    createdAt: row.created_at.toISOString(),
  };
}

export class MonitorEvalResultStore {
  constructor(private readonly sql: postgres.Sql) {}

  async save(result: MonitorEvalResult): Promise<void> {
    await this.sql`
      INSERT INTO monitor_eval_results (
        id, monitor_id, project_id, trace_id, run_id, score, passed, metrics, created_at
      ) VALUES (
        ${result.id},
        ${result.monitorId},
        ${result.projectId},
        ${result.traceId},
        ${result.runId},
        ${result.score},
        ${result.passed},
        ${this.sql.json(toJsonValue(result.metrics))},
        ${result.createdAt}
      )
      ON CONFLICT (monitor_id, trace_id) DO UPDATE SET
        id = EXCLUDED.id,
        project_id = EXCLUDED.project_id,
        run_id = EXCLUDED.run_id,
        score = EXCLUDED.score,
        passed = EXCLUDED.passed,
        metrics = EXCLUDED.metrics,
        created_at = EXCLUDED.created_at
    `;
  }

  async list(params: { monitorId: string; limit?: number }): Promise<MonitorEvalResult[]> {
    const rows = await this.sql<ResultRow[]>`
      SELECT * FROM monitor_eval_results
      WHERE monitor_id = ${params.monitorId}
      ORDER BY created_at DESC
      LIMIT ${params.limit ?? 100}
    `;
    return rows.map(rowToResult);
  }
}
