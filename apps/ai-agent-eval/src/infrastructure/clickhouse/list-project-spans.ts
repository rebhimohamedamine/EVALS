import type { ClickHouseClient } from "./client";
import type { ClickHouseSpanRow } from "./trace-mapper";
import { expandProjectIdsForQuery } from "../persistence/project-id-aliases";

export type ProjectSpanListItem = {
  traceId: string;
  spanId: string;
  sequence: number;
  operationName: string;
  durationMs: number;
  status: "ok" | "error";
  startedAt: string;
};

function spanListQueryParams(params: {
  projectId: string;
  apiKey: string;
  projectScoped?: boolean;
  since: Date;
  until: Date;
}) {
  return {
    p_project_ids: expandProjectIdsForQuery(params.projectId),
    p_api_key: params.apiKey,
    p_project_scoped: params.projectScoped ? 1 : 0,
    p_since: params.since,
    p_until: params.until,
  };
}

export async function countProjectSpansFromClickHouse(params: {
  client: ClickHouseClient;
  projectId: string;
  apiKey: string;
  projectScoped?: boolean;
  since: Date;
  until: Date;
}): Promise<number> {
  const rows = await params.client.query<{ total: string | number }>({
    query: `
      SELECT count() AS total
      FROM (
        SELECT 1
        FROM spans
        WHERE has({p_project_ids:Array(String)}, spans.ProjectId)
          AND spans.StartedAt >= {p_since:DateTime64(3)}
          AND spans.StartedAt < {p_until:DateTime64(3)}
          AND TraceId IN (
            SELECT TraceId
            FROM trace_summaries
            WHERE has({p_project_ids:Array(String)}, trace_summaries.ProjectId)
              AND ({p_project_scoped:UInt8} = 1 OR trace_summaries.ApiKey = {p_api_key:String})
              AND trace_summaries.StartedAt >= {p_since:DateTime64(3)}
              AND trace_summaries.StartedAt < {p_until:DateTime64(3)}
            GROUP BY ProjectId, TraceId
          )
        GROUP BY ProjectId, TraceId, SpanId
      )
    `,
    queryParams: spanListQueryParams(params),
  });

  return Math.max(0, Number(rows[0]?.total ?? 0));
}

export async function listProjectSpansFromClickHouse(params: {
  client: ClickHouseClient;
  projectId: string;
  apiKey: string;
  projectScoped?: boolean;
  since: Date;
  until: Date;
  limit: number;
  offset?: number;
}): Promise<ProjectSpanListItem[]> {
  const rows = await params.client.query<
    ClickHouseSpanRow & { TraceId: string }
  >({
    query: `
      SELECT
        TraceId,
        SpanId,
        argMax(Sequence, UpdatedAt) AS Sequence,
        argMax(Name, UpdatedAt) AS Name,
        argMax(Error, UpdatedAt) AS Error,
        argMax(LatencyMs, UpdatedAt) AS LatencyMs,
        argMax(StartedAt, UpdatedAt) AS StartedAt
      FROM spans
      WHERE has({p_project_ids:Array(String)}, spans.ProjectId)
        AND spans.StartedAt >= {p_since:DateTime64(3)}
        AND spans.StartedAt < {p_until:DateTime64(3)}
        AND TraceId IN (
          SELECT TraceId
          FROM trace_summaries
          WHERE has({p_project_ids:Array(String)}, trace_summaries.ProjectId)
            AND ({p_project_scoped:UInt8} = 1 OR trace_summaries.ApiKey = {p_api_key:String})
            AND trace_summaries.StartedAt >= {p_since:DateTime64(3)}
            AND trace_summaries.StartedAt < {p_until:DateTime64(3)}
          GROUP BY ProjectId, TraceId
        )
      GROUP BY ProjectId, TraceId, SpanId
      ORDER BY StartedAt DESC
      LIMIT {p_limit:UInt32}
      OFFSET {p_offset:UInt32}
    `,
    queryParams: {
      ...spanListQueryParams(params),
      p_limit: params.limit,
      p_offset: params.offset ?? 0,
    },
  });

  return rows.map((row) => ({
    traceId: row.TraceId,
    spanId: row.SpanId,
    sequence: Number(row.Sequence),
    operationName: row.Name,
    durationMs: Math.max(1, Number(row.LatencyMs)),
    status: row.Error ? ("error" as const) : ("ok" as const),
    startedAt: normalizeDateTime(row.StartedAt),
  }));
}

function normalizeDateTime(value: string): string {
  return value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
}
