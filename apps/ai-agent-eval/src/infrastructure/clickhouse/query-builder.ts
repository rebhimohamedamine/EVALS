import type { ListTracesFilter } from "../../domain/ports/trace-repository.port";
import { expandProjectIdsForQuery } from "../persistence/project-id-aliases";

export class ClickHouseTenancyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClickHouseTenancyError";
  }
}

export type TraceListQueryParams = {
  projectId: string;
  projectIds: string[];
  apiKey: string;
  projectScoped: boolean;
  since: Date;
  until: Date;
  conversationId?: string;
  status?: "running" | "completed" | "failed";
  limit: number;
  offset: number;
};

const DEFAULT_LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;

export function resolveTraceListQueryParams(params: {
  apiKey: string;
  filter?: ListTracesFilter;
}): TraceListQueryParams {
  const projectId = params.filter?.projectId?.trim();
  if (!projectId) {
    throw new ClickHouseTenancyError(
      "ClickHouse trace queries require projectId in the filter.",
    );
  }

  const since = params.filter?.since ?? defaultSinceRangeStart();
  const until = params.filter?.until ?? new Date();

  if (!params.filter?.since && !params.filter?.until) {
    logMissingTimeRangeWarning();
  }

  return {
    projectId,
    projectIds: expandProjectIdsForQuery(projectId),
    apiKey: params.apiKey,
    projectScoped: params.filter?.projectScoped === true,
    since,
    until,
    conversationId: params.filter?.conversationId,
    status: params.filter?.status,
    limit: params.filter?.limit ?? 50,
    offset: params.filter?.offset ?? 0,
  };
}

function defaultSinceRangeStart(): Date {
  return new Date(Date.now() - DEFAULT_LOOKBACK_MS);
}

function logMissingTimeRangeWarning(): void {
  if (process.env["NODE_ENV"] === "production") return;
  console.warn(
    "[clickhouse] Trace list query missing explicit time range; defaulting to last 90 days.",
  );
}

export function buildTraceSummariesListQuery(): string {
  return `
    SELECT
      TraceId,
      argMax(ConversationId, UpdatedAt) AS ConversationId,
      argMax(AgentVersion, UpdatedAt) AS AgentVersion,
      argMax(ModelName, UpdatedAt) AS ModelName,
      argMax(Status, UpdatedAt) AS Status,
      argMax(Input, UpdatedAt) AS Input,
      argMax(Output, UpdatedAt) AS Output,
      argMax(Error, UpdatedAt) AS Error,
      argMax(TotalLatencyMs, UpdatedAt) AS TotalLatencyMs,
      argMax(PromptTokens, UpdatedAt) AS PromptTokens,
      argMax(CompletionTokens, UpdatedAt) AS CompletionTokens,
      argMax(TotalTokens, UpdatedAt) AS TotalTokens,
      argMax(CostUsd, UpdatedAt) AS CostUsd,
      argMax(SpanCount, UpdatedAt) AS SpanCount,
      argMax(ToolCalls, UpdatedAt) AS ToolCalls,
      argMax(Metadata, UpdatedAt) AS Metadata,
      argMax(ApiKey, UpdatedAt) AS ApiKey,
      argMax(StartedAt, UpdatedAt) AS StartedAt,
      argMax(EndedAt, UpdatedAt) AS EndedAt
    FROM trace_summaries
    WHERE has({p_project_ids:Array(String)}, trace_summaries.ProjectId)
      AND ({p_project_scoped:UInt8} = 1 OR trace_summaries.ApiKey = {p_api_key:String})
      AND trace_summaries.StartedAt >= {p_since:DateTime64(3)}
      AND trace_summaries.StartedAt < {p_until:DateTime64(3)}
      AND ({p_conversation_id:String} = '' OR trace_summaries.ConversationId = {p_conversation_id:String})
      AND ({p_status:String} = '' OR trace_summaries.Status = {p_status:String})
    GROUP BY ProjectId, TraceId
    ORDER BY StartedAt DESC
    LIMIT {p_limit:UInt32}
    OFFSET {p_offset:UInt32}
  `;
}

export function buildTraceDetailQuery(): string {
  return `
    SELECT
      TraceId,
      argMax(ConversationId, UpdatedAt) AS ConversationId,
      argMax(AgentVersion, UpdatedAt) AS AgentVersion,
      argMax(ModelName, UpdatedAt) AS ModelName,
      argMax(Status, UpdatedAt) AS Status,
      argMax(Input, UpdatedAt) AS Input,
      argMax(Output, UpdatedAt) AS Output,
      argMax(Error, UpdatedAt) AS Error,
      argMax(TotalLatencyMs, UpdatedAt) AS TotalLatencyMs,
      argMax(PromptTokens, UpdatedAt) AS PromptTokens,
      argMax(CompletionTokens, UpdatedAt) AS CompletionTokens,
      argMax(TotalTokens, UpdatedAt) AS TotalTokens,
      argMax(CostUsd, UpdatedAt) AS CostUsd,
      argMax(SpanCount, UpdatedAt) AS SpanCount,
      argMax(ToolCalls, UpdatedAt) AS ToolCalls,
      argMax(Metadata, UpdatedAt) AS Metadata,
      argMax(ApiKey, UpdatedAt) AS ApiKey,
      argMax(StartedAt, UpdatedAt) AS StartedAt,
      argMax(EndedAt, UpdatedAt) AS EndedAt
    FROM trace_summaries
    WHERE trace_summaries.ProjectId = {p_project_id:String}
      AND ({p_project_scoped:UInt8} = 1 OR trace_summaries.ApiKey = {p_api_key:String})
      AND trace_summaries.TraceId = {p_trace_id:String}
      AND trace_summaries.StartedAt >= {p_since:DateTime64(3)}
      AND trace_summaries.StartedAt < {p_until:DateTime64(3)}
    GROUP BY ProjectId, TraceId
    LIMIT 1
  `;
}

export function buildTraceSpansQuery(): string {
  return `
    SELECT
      SpanId,
      argMax(ParentSpanId, UpdatedAt) AS ParentSpanId,
      argMax(Sequence, UpdatedAt) AS Sequence,
      argMax(Type, UpdatedAt) AS Type,
      argMax(Name, UpdatedAt) AS Name,
      argMax(Input, UpdatedAt) AS Input,
      argMax(Output, UpdatedAt) AS Output,
      argMax(Error, UpdatedAt) AS Error,
      argMax(LatencyMs, UpdatedAt) AS LatencyMs,
      argMax(PromptTokens, UpdatedAt) AS PromptTokens,
      argMax(CompletionTokens, UpdatedAt) AS CompletionTokens,
      argMax(TotalTokens, UpdatedAt) AS TotalTokens,
      argMax(Metadata, UpdatedAt) AS Metadata,
      argMax(StartedAt, UpdatedAt) AS StartedAt,
      argMax(EndedAt, UpdatedAt) AS EndedAt
    FROM spans
    WHERE spans.ProjectId = {p_project_id:String}
      AND spans.TraceId = {p_trace_id:String}
      AND spans.StartedAt >= {p_since:DateTime64(3)}
      AND spans.StartedAt < {p_until:DateTime64(3)}
    GROUP BY ProjectId, TraceId, SpanId
    ORDER BY Sequence ASC
  `;
}
