import { readTraceCostUsd } from "../../application/enrichment/cost-enrichment";
import type { Trace, TraceStep, TokenUsage } from "../../domain/trace";
import { resolveTraceOrigin } from "../../domain/trace";
import { resolveCanonicalProjectId } from "../persistence/project-id-aliases";
import { getDashboardApiKey } from "../persistence/project-scope";

const EMPTY_TOKEN_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
};

function stringify(value: unknown): string {
  if (value == null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function normalizeTraceForClickHouse(trace: Trace): Trace {
  const steps = Array.isArray(trace.steps) ? trace.steps : [];
  const rawProjectId = trace.projectId?.trim() || "default";
  const origin = resolveTraceOrigin(trace);
  return {
    ...trace,
    projectId: resolveCanonicalProjectId(rawProjectId),
    steps,
    totalTokenUsage: trace.totalTokenUsage ?? EMPTY_TOKEN_USAGE,
    apiKey: trace.apiKey?.trim() || getDashboardApiKey() || "",
    totalLatencyMs: Number.isFinite(trace.totalLatencyMs) ? trace.totalLatencyMs : 0,
    metadata: { ...(trace.metadata ?? {}), origin },
    conversationId: trace.conversationId || trace.id,
    agentVersion: trace.agentVersion || "unknown",
    modelName: trace.modelName || "unknown",
    status: trace.status ?? "completed",
    error: trace.error ?? null,
    endedAt: trace.endedAt ?? null,
    origin,
  };
}

export function traceToSummaryRow(trace: Trace, updatedAt = new Date()) {
  const normalized = normalizeTraceForClickHouse(trace);
  return {
    ProjectId: normalized.projectId,
    TraceId: normalized.id,
    ApiKey: normalized.apiKey,
    ConversationId: normalized.conversationId,
    AgentVersion: normalized.agentVersion,
    ModelName: normalized.modelName,
    Status: normalized.status,
    Input: stringify(normalized.input),
    Output: stringify(normalized.output),
    Error: normalized.error,
    TotalLatencyMs: normalized.totalLatencyMs,
    PromptTokens: normalized.totalTokenUsage.promptTokens,
    CompletionTokens: normalized.totalTokenUsage.completionTokens,
    TotalTokens: normalized.totalTokenUsage.totalTokens,
    CostUsd: readTraceCostUsd(normalized),
    SpanCount: normalized.steps.length + 1,
    ToolCalls: JSON.stringify(
      normalized.steps.filter((step) => step.type === "tool_call").map((step) => step.name),
    ),
    Metadata: JSON.stringify(normalized.metadata),
    StartedAt: formatDateTime64(normalized.startedAt),
    EndedAt: normalized.endedAt ? formatDateTime64(normalized.endedAt) : null,
    UpdatedAt: formatDateTime64(updatedAt),
  };
}

export function traceStepsToSpanRows(
  trace: Trace,
  updatedAt = new Date(),
): Record<string, unknown>[] {
  const normalized = normalizeTraceForClickHouse(trace);
  return normalized.steps.map((step) =>
    stepToSpanRow(normalized.projectId, step, updatedAt),
  );
}

export function stepToSpanRow(
  projectId: string,
  step: TraceStep,
  updatedAt = new Date(),
): Record<string, unknown> {
  return {
    ProjectId: projectId,
    TraceId: step.traceId,
    SpanId: step.id,
    ParentSpanId: step.parentId,
    Sequence: step.sequence,
    Type: step.type,
    Name: step.name,
    Input: stringify(step.input),
    Output: stringify(step.output),
    Error: step.error,
    LatencyMs: step.latencyMs,
    PromptTokens: step.tokenUsage?.promptTokens ?? null,
    CompletionTokens: step.tokenUsage?.completionTokens ?? null,
    TotalTokens: step.tokenUsage?.totalTokens ?? null,
    Metadata: JSON.stringify(step.metadata),
    StartedAt: formatDateTime64(step.startedAt),
    EndedAt: formatDateTime64(step.endedAt),
    UpdatedAt: formatDateTime64(updatedAt),
  };
}

function formatDateTime64(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "");
}

export type ClickHouseSummaryRow = {
  TraceId: string;
  ConversationId: string;
  AgentVersion: string;
  ModelName: string;
  Status: string;
  Input: string;
  Output: string;
  Error: string | null;
  TotalLatencyMs: number;
  PromptTokens: number;
  CompletionTokens: number;
  TotalTokens: number;
  CostUsd: number | null;
  SpanCount: number;
  ToolCalls: string;
  Metadata: string;
  ApiKey: string;
  StartedAt: string;
  EndedAt: string | null;
};

export type ClickHouseSpanRow = {
  SpanId: string;
  ParentSpanId: string | null;
  Sequence: number;
  Type: string;
  Name: string;
  Input: string;
  Output: string;
  Error: string | null;
  LatencyMs: number;
  PromptTokens: number | null;
  CompletionTokens: number | null;
  TotalTokens: number | null;
  Metadata: string;
  StartedAt: string;
  EndedAt: string;
};

function buildListStubSteps(
  traceId: Trace["id"],
  startedAt: Date,
  spanCount: number,
  toolCalls: string[],
): TraceStep[] {
  // List queries do not load span rows. Keep tool_call typing so dashboard
  // toListItem can surface ToolCalls (previously stubs were always "custom").
  const toolSteps: TraceStep[] = toolCalls.map((name, index) => ({
    id: "" as TraceStep["id"],
    traceId,
    parentId: null,
    sequence: index,
    type: "tool_call",
    name,
    input: null,
    output: null,
    error: null,
    latencyMs: 0,
    tokenUsage: null,
    metadata: {},
    artifacts: [],
    startedAt,
    endedAt: startedAt,
  }));

  const remaining = Math.max(0, spanCount - 1 - toolSteps.length);
  const padding: TraceStep[] = Array.from({ length: remaining }, (_, index) => ({
    id: "" as TraceStep["id"],
    traceId,
    parentId: null,
    sequence: toolSteps.length + index,
    type: "custom",
    name: "step",
    input: null,
    output: null,
    error: null,
    latencyMs: 0,
    tokenUsage: null,
    metadata: {},
    artifacts: [],
    startedAt,
    endedAt: startedAt,
  }));

  return [...toolSteps, ...padding];
}

export function summaryRowToTrace(
  projectId: string,
  row: ClickHouseSummaryRow,
  steps: ClickHouseSpanRow[],
): Trace {
  const metadata = safeParseJson(row.Metadata);
  const toolCalls = safeParseStringArray(row.ToolCalls);
  const spanCount = Math.max(1, Number(row.SpanCount ?? 1));
  const startedAt = parseDateTime64(row.StartedAt);
  const stubSteps = buildListStubSteps(
    row.TraceId as Trace["id"],
    startedAt,
    spanCount,
    toolCalls,
  );

  const origin = resolveTraceOrigin({
    origin: undefined,
    metadata,
  });

  return {
    id: row.TraceId as Trace["id"],
    projectId,
    conversationId: row.ConversationId,
    agentVersion: row.AgentVersion,
    modelName: row.ModelName,
    input: row.Input.length > 0 ? row.Input : null,
    output: row.Output.length > 0 ? row.Output : null,
    steps:
      steps.length > 0
        ? steps.map((step) => spanRowToStep(row.TraceId as Trace["id"], step))
        : stubSteps,
    status: row.Status as Trace["status"],
    error: row.Error,
    totalLatencyMs: Number(row.TotalLatencyMs),
    totalTokenUsage: {
      promptTokens: Number(row.PromptTokens),
      completionTokens: Number(row.CompletionTokens),
      totalTokens: Number(row.TotalTokens),
    },
    metadata: {
      ...metadata,
      spanCount,
      toolCalls,
      origin,
    },
    apiKey: row.ApiKey,
    startedAt,
    endedAt: row.EndedAt ? parseDateTime64(row.EndedAt) : null,
    origin,
  };
}

function spanRowToStep(traceId: Trace["id"], row: ClickHouseSpanRow): TraceStep {
  const tokenUsage =
    row.TotalTokens != null
      ? {
          promptTokens: Number(row.PromptTokens ?? 0),
          completionTokens: Number(row.CompletionTokens ?? 0),
          totalTokens: Number(row.TotalTokens ?? 0),
        }
      : null;

  return {
    id: row.SpanId as TraceStep["id"],
    traceId,
    parentId: row.ParentSpanId,
    sequence: Number(row.Sequence),
    type: row.Type as TraceStep["type"],
    name: row.Name,
    input: row.Input.length > 0 ? row.Input : null,
    output: row.Output.length > 0 ? row.Output : null,
    error: row.Error,
    latencyMs: Number(row.LatencyMs),
    tokenUsage,
    metadata: safeParseJson(row.Metadata),
    artifacts: [],
    startedAt: parseDateTime64(row.StartedAt),
    endedAt: parseDateTime64(row.EndedAt),
  };
}

function safeParseStringArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

function safeParseJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseDateTime64(value: string): Date {
  return new Date(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
}
