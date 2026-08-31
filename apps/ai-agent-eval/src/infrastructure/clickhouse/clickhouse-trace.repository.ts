import type {
  ListTracesFilter,
  TraceReadOptions,
  TraceRepository,
} from "../../domain/ports/trace-repository.port";
import type { Trace, TraceId } from "../../domain/trace";
import type { ClickHouseClient } from "./client";
import {
  buildTraceDetailQuery,
  buildTraceSpansQuery,
  buildTraceSummariesListQuery,
  resolveTraceListQueryParams,
} from "./query-builder";
import {
  summaryRowToTrace,
  traceStepsToSpanRows,
  traceToSummaryRow,
  type ClickHouseSpanRow,
  type ClickHouseSummaryRow,
} from "./trace-mapper";

const DETAIL_LOOKBACK_MS = 365 * 24 * 60 * 60 * 1000;

export class ClickHouseTraceRepository implements TraceRepository {
  constructor(private readonly client: ClickHouseClient) {}

  async save(trace: Trace): Promise<void> {
    const updatedAt = new Date();
    await this.client.insertJsonEachRow({
      table: "trace_summaries",
      rows: [traceToSummaryRow(trace, updatedAt)],
    });
    await this.client.insertJsonEachRow({
      table: "spans",
      rows: traceStepsToSpanRows(trace, updatedAt),
    });
  }

  async findById(
    id: TraceId,
    apiKey: string,
    options?: TraceReadOptions,
  ): Promise<Trace | null> {
    const projectScoped = options?.projectScoped === true;
    const until = new Date();
    const since = new Date(until.getTime() - DETAIL_LOOKBACK_MS);
    const projectId = await this.lookupProjectId(
      id,
      apiKey,
      since,
      until,
      projectScoped,
    );
    if (!projectId) return null;

    const summaryRows = await this.client.query<ClickHouseSummaryRow>({
      query: buildTraceDetailQuery(),
      queryParams: {
        p_project_id: projectId,
        p_api_key: apiKey,
        p_project_scoped: projectScoped ? 1 : 0,
        p_trace_id: id,
        p_since: since,
        p_until: until,
      },
    });

    const summary = summaryRows[0];
    if (!summary) return null;

    const spanRows = await this.client.query<ClickHouseSpanRow>({
      query: buildTraceSpansQuery(),
      queryParams: {
        p_project_id: projectId,
        p_trace_id: id,
        p_since: since,
        p_until: until,
      },
    });

    return summaryRowToTrace(projectId, summary, spanRows);
  }

  async list(apiKey: string, filter?: ListTracesFilter): Promise<Trace[]> {
    const queryParams = resolveTraceListQueryParams({ apiKey, filter });
    const rows = await this.client.query<ClickHouseSummaryRow>({
      query: buildTraceSummariesListQuery(),
      queryParams: {
        p_project_ids: queryParams.projectIds,
        p_api_key: queryParams.apiKey,
        p_project_scoped: queryParams.projectScoped ? 1 : 0,
        p_since: queryParams.since,
        p_until: queryParams.until,
        p_conversation_id: queryParams.conversationId ?? "",
        p_status: queryParams.status ?? "",
        p_limit: queryParams.limit,
        p_offset: queryParams.offset,
      },
    });

    return rows.map((row) =>
      summaryRowToTrace(queryParams.projectId, row, []),
    );
  }

  private async lookupProjectId(
    traceId: TraceId,
    apiKey: string,
    since: Date,
    until: Date,
    projectScoped: boolean,
  ): Promise<string | null> {
    const rows = await this.client.query<{ ProjectId: string }>({
      query: `
        SELECT ProjectId
        FROM trace_summaries
        WHERE trace_summaries.TraceId = {p_trace_id:String}
          AND ({p_project_scoped:UInt8} = 1 OR trace_summaries.ApiKey = {p_api_key:String})
          AND trace_summaries.StartedAt >= {p_since:DateTime64(3)}
          AND trace_summaries.StartedAt < {p_until:DateTime64(3)}
        ORDER BY UpdatedAt DESC
        LIMIT 1
      `,
      queryParams: {
        p_trace_id: traceId,
        p_api_key: apiKey,
        p_project_scoped: projectScoped ? 1 : 0,
        p_since: since,
        p_until: until,
      },
    });
    return rows[0]?.ProjectId ?? null;
  }
}
