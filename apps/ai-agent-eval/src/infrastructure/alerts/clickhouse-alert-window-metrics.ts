import type { ClickHouseClient } from "../clickhouse/client";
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

export class ClickHouseAlertWindowMetricsQuery implements AlertWindowMetricsQuery {
  constructor(private readonly client: ClickHouseClient) {}

  async queryWindow(params: {
    projectId: string;
    windowMinutes: number;
    now?: Date;
  }): Promise<AlertWindowSnapshot> {
    const until = params.now ?? new Date();
    const since = new Date(
      until.getTime() - Math.max(params.windowMinutes, 1) * 60_000,
    );

    const rows = await this.client.query<{
      sample_count: number | string;
      latency_avg: number | string | null;
      latency_min: number | string | null;
      latency_max: number | string | null;
      latency_sum: number | string | null;
      tokens_avg: number | string | null;
      tokens_min: number | string | null;
      tokens_max: number | string | null;
      tokens_sum: number | string | null;
      failed_count: number | string;
      completed_count: number | string;
    }>({
      query: `
        SELECT
          count() AS sample_count,
          avg(Latency) AS latency_avg,
          min(Latency) AS latency_min,
          max(Latency) AS latency_max,
          sum(Latency) AS latency_sum,
          avg(Tokens) AS tokens_avg,
          min(Tokens) AS tokens_min,
          max(Tokens) AS tokens_max,
          sum(Tokens) AS tokens_sum,
          countIf(Status = 'failed') AS failed_count,
          countIf(Status = 'completed') AS completed_count
        FROM (
          SELECT
            argMax(TotalLatencyMs, UpdatedAt) AS Latency,
            argMax(TotalTokens, UpdatedAt) AS Tokens,
            argMax(Status, UpdatedAt) AS Status
          FROM trace_summaries
          WHERE has({p_project_ids:Array(String)}, trace_summaries.ProjectId)
            AND trace_summaries.StartedAt >= {p_since:DateTime64(3)}
            AND trace_summaries.StartedAt < {p_until:DateTime64(3)}
          GROUP BY ProjectId, TraceId
        )
      `,
      queryParams: {
        p_project_ids: expandProjectIdsForQuery(params.projectId),
        p_since: since,
        p_until: until,
      },
    });

    const row = rows[0];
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
