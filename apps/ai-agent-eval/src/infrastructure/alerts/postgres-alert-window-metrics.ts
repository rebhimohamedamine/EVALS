import type postgres from "postgres";
import {
  emptyWindowSnapshot,
  snapshotFromCounts,
  type AlertWindowMetricsQuery,
  type AlertWindowSnapshot,
} from "../../application/alerts/alert-window-metrics";
import { expandProjectIdsForQuery } from "../persistence/project-id-aliases";

function toNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export class PostgresAlertWindowMetricsQuery implements AlertWindowMetricsQuery {
  constructor(private readonly sql: postgres.Sql) {}

  async queryWindow(params: {
    projectId: string;
    windowMinutes: number;
    now?: Date;
  }): Promise<AlertWindowSnapshot> {
    const until = params.now ?? new Date();
    const since = new Date(
      until.getTime() - Math.max(params.windowMinutes, 1) * 60_000,
    );
    const projectIds = expandProjectIdsForQuery(params.projectId);

    const [row] = await this.sql<
      Array<{
        sample_count: string | number;
        latency_avg: string | number | null;
        latency_min: string | number | null;
        latency_max: string | number | null;
        latency_sum: string | number | null;
        tokens_avg: string | number | null;
        tokens_min: string | number | null;
        tokens_max: string | number | null;
        tokens_sum: string | number | null;
        failed_count: string | number;
        completed_count: string | number;
      }>
    >`
      SELECT
        count(*)::int AS sample_count,
        avg(total_latency_ms) AS latency_avg,
        min(total_latency_ms) AS latency_min,
        max(total_latency_ms) AS latency_max,
        coalesce(sum(total_latency_ms), 0) AS latency_sum,
        avg(total_tokens) AS tokens_avg,
        min(total_tokens) AS tokens_min,
        max(total_tokens) AS tokens_max,
        coalesce(sum(total_tokens), 0) AS tokens_sum,
        count(*) FILTER (WHERE status = 'failed')::int AS failed_count,
        count(*) FILTER (WHERE status = 'completed')::int AS completed_count
      FROM traces
      WHERE project_id IN ${this.sql(projectIds)}
        AND started_at >= ${since}
        AND started_at < ${until}
    `;

    if (!row || toNumber(row.sample_count) === 0) return emptyWindowSnapshot();

    return snapshotFromCounts({
      sampleCount: toNumber(row.sample_count),
      latencyAvg: toNumber(row.latency_avg),
      latencyMin: toNumber(row.latency_min),
      latencyMax: toNumber(row.latency_max),
      latencySum: toNumber(row.latency_sum),
      tokensAvg: toNumber(row.tokens_avg),
      tokensMin: toNumber(row.tokens_min),
      tokensMax: toNumber(row.tokens_max),
      tokensSum: toNumber(row.tokens_sum),
      failedCount: toNumber(row.failed_count),
      completedCount: toNumber(row.completed_count),
    });
  }
}
