import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import { Project } from "@/types/project";
import {
  DashboardMetricItem,
  DashboardProjectItem,
  DashboardSpan,
  DashboardTraceDetail,
  DashboardTraceListItem,
  DashboardProjectSpanListItem,
  ExperimentSummary,
  ObservabilityStream,
  ObservabilityTrace,
  TraceDetailMetrics,
  TraceDatasetStats,
} from "@/types/observability";

type DashboardProjectsResponse = {
  projects: DashboardProjectItem[];
};

type DashboardTracesResponse = {
  traces: DashboardTraceListItem[];
};

type UnknownRecord = Record<string, unknown>;

const DASHBOARD_METRIC_LIST_PATHS = [
  "/metrics",
  "/metric-definitions",
  "/metric_definitions",
  "/evals/metrics",
  "/evaluations/metrics",
  "/presets/metrics",
] as const;

const DASHBOARD_METRIC_DETAIL_PREFIXES = [
  "/metrics",
  "/metric-definitions",
  "/metric_definitions",
  "/evals/metrics",
  "/evaluations/metrics",
  "/presets/metrics",
] as const;

type DashboardProjectOptions = {
  limit?: number;
  lookback?: string;
  orgId?: string;
};

type DashboardTracesOptions = {
  projectId?: string;
  limit?: number;
  lookback?: string;
  offset?: number;
};

export const TRACE_LIST_PAGE_SIZE = 5_000;
export const SPAN_LIST_PAGE_SIZE = 10_000;

function buildDashboardApiUrl(
  path: string,
  query?: Record<string, string | number | undefined>,
) {
  const base = getApiBaseUrl();
  const url = new URL(`/dashboard/api${path}`, `${base}/`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) {
        continue;
      }

      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

async function fetchJson<T>(
  path: string,
  query?: Record<string, string | number | undefined>,
  // See lib/api/evaluation.ts's fetchEvaluationJson for why this exists:
  // Server Components have no browser cookie jar, so callers that must
  // resolve the real signed-in caller pass their own forwarded session
  // cookie header (lib/server/forwarded-session.ts). Its presence also
  // skips the shared-key fallback entirely.
  extraHeaders?: HeadersInit,
) {
  const response = await fetch(buildDashboardApiUrl(path, query), {
    cache: "no-store",
    credentials: "include",
    headers: extraHeaders
      ? withForwardedSessionHeaders(extraHeaders)
      : withAuthHeaders(),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Dashboard API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

async function sendJson<T>(
  path: string,
  method: "POST" | "PATCH",
  body: unknown,
) {
  const response = await fetch(buildDashboardApiUrl(path), {
    method,
    cache: "no-store",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...withAuthHeaders(),
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Dashboard API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

async function fetchFirstAvailableJson<T>(paths: readonly string[]): Promise<{
  data: T;
  path: string;
}> {
  let lastError: Error | null = null;

  for (const path of paths) {
    try {
      const response = await fetch(buildDashboardApiUrl(path), {
        cache: "no-store",
        credentials: "include",
        headers: withAuthHeaders(),
      });

      if (response.status === 404) {
        continue;
      }

      if (!response.ok) {
        const message = await response.text();
        lastError = new Error(
          `Dashboard API request failed (${response.status}) for ${path}: ${message}`,
        );
        continue;
      }

      return {
        data: (await response.json()) as T,
        path,
      };
    } catch (error) {
      lastError =
        error instanceof Error
          ? error
          : new Error("Failed to reach dashboard API.");
    }
  }

  if (lastError) {
    throw lastError;
  }

  throw new Error("Dashboard metrics endpoint was not found on the backend.");
}

function formatProjectName(projectId: string) {
  return projectId
    .trim()
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatRelativeTime(isoTimestamp: string | null) {
  if (!isoTimestamp) {
    return "No activity";
  }

  const timestamp = Date.parse(isoTimestamp);
  if (Number.isNaN(timestamp)) {
    return "Unknown";
  }

  const diffMs = Date.now() - timestamp;
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) {
    return "Just now";
  }
  if (diffMinutes < 60) {
    return `${diffMinutes} min ago`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours} ${diffHours === 1 ? "hour" : "hours"} ago`;
  }

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) {
    return `${diffDays} ${diffDays === 1 ? "day" : "days"} ago`;
  }

  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

function safeParseJson(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getValueAtPath(source: UnknownRecord, path: string) {
  const parts = path.split(".");
  let current: unknown = source;

  for (const part of parts) {
    if (!isRecord(current)) {
      return null;
    }

    current = current[part];
  }

  return current ?? null;
}

function coerceString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return null;
}

function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }

    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (Array.isArray(value)) {
    return value.length;
  }

  return null;
}

function coerceBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") {
      return true;
    }
    if (normalized === "false") {
      return false;
    }
  }

  return null;
}

function coerceStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (typeof entry === "string") {
          return entry.trim();
        }

        if (isRecord(entry)) {
          return (
            coerceString(entry.name) ??
            coerceString(entry.label) ??
            coerceString(entry.value) ??
            coerceString(entry.id) ??
            ""
          );
        }

        return coerceString(entry) ?? "";
      })
      .filter((entry) => entry.length > 0);
  }

  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  return [];
}

function stringifyRichValue(value: unknown): string | null {
  const direct = coerceString(value);
  if (direct) {
    return direct;
  }

  if (Array.isArray(value)) {
    const list = value
      .map((entry) => stringifyRichValue(entry))
      .filter(
        (entry): entry is string =>
          typeof entry === "string" && entry.length > 0,
      );

    return list.length > 0 ? list.join("\n\n") : null;
  }

  if (isRecord(value)) {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return null;
    }
  }

  return null;
}

function getFirstMatchingValue(source: UnknownRecord, paths: string[]) {
  for (const path of paths) {
    const value = getValueAtPath(source, path);
    if (value !== null && value !== undefined) {
      return value;
    }
  }

  return null;
}

function buildOwnerInitials(owner: string | null) {
  if (!owner) {
    return null;
  }

  const parts = owner
    .split(/[\s._-]+/g)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return owner.slice(0, 2).toUpperCase();
  }

  return parts
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

function extractMetricCollection(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (!isRecord(payload)) {
    return [];
  }

  const listCandidate =
    payload.metrics ??
    payload.items ??
    payload.data ??
    payload.results ??
    payload.metricDefinitions ??
    payload.metric_definitions;

  return Array.isArray(listCandidate) ? listCandidate : [];
}

function extractMetricRecord(payload: unknown): UnknownRecord | null {
  if (isRecord(payload)) {
    if (isRecord(payload.metric)) {
      return payload.metric;
    }
    if (isRecord(payload.item)) {
      return payload.item;
    }
    if (isRecord(payload.data)) {
      return payload.data;
    }

    return payload;
  }

  return null;
}

function normalizeMetricItem(
  value: unknown,
  index: number,
): DashboardMetricItem | null {
  if (!isRecord(value)) {
    return null;
  }

  const id =
    coerceString(
      getFirstMatchingValue(value, [
        "id",
        "metricId",
        "metric_id",
        "slug",
        "key",
      ]),
    ) ?? `metric-${index + 1}`;
  const name =
    coerceString(
      getFirstMatchingValue(value, [
        "name",
        "title",
        "label",
        "metricName",
        "metric_name",
      ]),
    ) ?? id;
  const description =
    coerceString(
      getFirstMatchingValue(value, [
        "description",
        "summary",
        "purpose",
        "details",
      ]),
    ) ?? "";
  const type =
    coerceString(
      getFirstMatchingValue(value, [
        "type",
        "metricType",
        "metric_type",
        "kind",
      ]),
    ) ?? "Custom";
  const level =
    coerceString(
      getFirstMatchingValue(value, [
        "level",
        "metricLevel",
        "metric_level",
        "scope",
      ]),
    ) ?? "Workspace";
  const owner =
    coerceString(
      getFirstMatchingValue(value, [
        "owner",
        "owner.name",
        "createdBy",
        "createdBy.name",
        "updatedBy",
        "author",
      ]),
    ) ?? null;
  const updatedAt =
    coerceString(
      getFirstMatchingValue(value, [
        "updatedAt",
        "updated_at",
        "lastEdited",
        "lastModified",
        "createdAt",
      ]),
    ) ?? null;
  const prompt = stringifyRichValue(
    getFirstMatchingValue(value, [
      "prompt",
      "metricPrompt",
      "metric_prompt",
      "instructions",
      "template",
      "config.prompt",
      "config.instructions",
      "definition.prompt",
      "definition.instructions",
    ]),
  );
  const rubric = stringifyRichValue(
    getFirstMatchingValue(value, [
      "rubric",
      "criteria",
      "evaluationCriteria",
      "evaluation_criteria",
      "config.rubric",
      "config.criteria",
      "definition.rubric",
      "judge.rubric",
    ]),
  );

  return {
    id,
    name,
    description,
    type,
    level,
    tags: coerceStringArray(
      getFirstMatchingValue(value, [
        "tags",
        "labels",
        "categories",
        "metadata.tags",
        "metadata.labels",
      ]),
    ),
    projectCount:
      coerceNumber(
        getFirstMatchingValue(value, [
          "projectCount",
          "project_count",
          "projectsUsed",
          "projects_used",
          "usageCount",
          "usage_count",
          "projects",
        ]),
      ) ?? null,
    owner,
    ownerInitials: buildOwnerInitials(owner),
    updatedAt,
    prompt,
    rubric,
    model:
      coerceString(
        getFirstMatchingValue(value, [
          "model",
          "judgeModel",
          "judge_model",
          "config.model",
        ]),
      ) ?? null,
    judgeCount:
      coerceNumber(
        getFirstMatchingValue(value, [
          "judgeCount",
          "judge_count",
          "numJudges",
          "judges",
        ]),
      ) ?? null,
    stepByStepReasoning:
      coerceBoolean(
        getFirstMatchingValue(value, [
          "stepByStepReasoning",
          "step_by_step_reasoning",
          "chainOfThought",
          "config.stepByStepReasoning",
        ]),
      ) ?? null,
    definitionSource:
      coerceString(
        getFirstMatchingValue(value, [
          "definitionSource",
          "definition_source",
          "source",
        ]),
      ) ?? null,
    selectionStorage:
      coerceString(
        getFirstMatchingValue(value, [
          "selectionStorage",
          "selection_storage",
          "storage",
        ]),
      ) ?? null,
    requiredInputs: coerceStringArray(
      getFirstMatchingValue(value, [
        "requiredInputs",
        "required_inputs",
        "requires",
      ]),
    ),
    scoringMethod:
      coerceString(
        getFirstMatchingValue(value, [
          "scoringMethod",
          "scoring_method",
          "implementation",
        ]),
      ) ?? null,
    passCondition:
      coerceString(
        getFirstMatchingValue(value, [
          "passCondition",
          "pass_condition",
          "threshold",
        ]),
      ) ?? null,
    rubricId:
      coerceString(
        getFirstMatchingValue(value, ["rubricId", "rubric_id", "rubric.id"]),
      ) ?? null,
    rubricVersion:
      coerceString(
        getFirstMatchingValue(value, [
          "rubricVersion",
          "rubric_version",
          "rubric.version",
        ]),
      ) ?? null,
    runtimeInputs: coerceStringArray(
      getFirstMatchingValue(value, [
        "runtimeInputs",
        "runtime_inputs",
        "evidence",
      ]),
    ),
  };
}

function normalizeStreamId(raw: string) {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  return slug.length > 0 ? slug : "all-traces";
}

function getInputParts(inputValue: string) {
  const parsed = safeParseJson(inputValue);

  if (!parsed || typeof parsed !== "object") {
    return {
      role: "user",
      prompt: inputValue,
      context: "",
    };
  }

  const object = parsed as Record<string, unknown>;
  const prompt =
    typeof object.prompt === "string"
      ? object.prompt
      : typeof object.input === "string"
        ? object.input
        : typeof object.question === "string"
          ? object.question
          : inputValue;
  const context =
    typeof object.context === "string"
      ? object.context
      : typeof object.metadata === "string"
        ? object.metadata
        : "";
  const role = typeof object.role === "string" ? object.role : "user";

  return {
    role,
    prompt,
    context,
  };
}

function getStreamId(trace: DashboardTraceListItem) {
  return normalizeStreamId(
    trace.conversationSlug || trace.conversationId || "all-traces",
  );
}

function toObservabilityTrace(
  trace: DashboardTraceListItem,
): ObservabilityTrace {
  const input = getInputParts(trace.inputValue);

  return {
    traceId: trace.traceId,
    streamId: getStreamId(trace),
    sessionId: trace.conversationId || trace.conversationSlug || trace.traceId,
    createdAt: trace.startTime,
    input,
    output: trace.outputValue,
    agentDecision: trace.status === "ok" ? true : false,
    toolErrorRate: trace.status === "ok" ? 0 : 1,
    toolSelectionQuality: trace.status === "ok" ? true : false,
    spanCount: trace.spanCount,
    durationMs: trace.durationMs,
    model: trace.model,
    status: trace.status,
    totalTokens: Number(trace.tokens.total) || 0,
    promptTokens: Number(trace.tokens.prompt) || 0,
    completionTokens: Number(trace.tokens.completion) || 0,
    costUsd:
      typeof trace.cost?.usd === "number" && Number.isFinite(trace.cost.usd)
        ? trace.cost.usd
        : null,
    toolCalls: trace.toolCalls,
  };
}

function toObservabilityStreamRows(traces: ObservabilityTrace[]) {
  const grouped = new Map<
    string,
    { traceCount: number; latest: number; model: string }
  >();

  for (const trace of traces) {
    const timestamp = Date.parse(trace.createdAt);
    const existing = grouped.get(trace.streamId);

    if (!existing) {
      grouped.set(trace.streamId, {
        traceCount: 1,
        latest: Number.isNaN(timestamp) ? 0 : timestamp,
        model: trace.model,
      });
      continue;
    }

    existing.traceCount += 1;
    if (!Number.isNaN(timestamp) && timestamp > existing.latest) {
      existing.latest = timestamp;
    }
  }

  return Array.from(grouped.entries())
    .map(([id, data]) => ({
      id,
      name: formatProjectName(id),
      source: data.model,
      lastActivity:
        data.latest > 0
          ? formatRelativeTime(new Date(data.latest).toISOString())
          : "No data",
      traceCount: data.traceCount,
    }))
    .sort((a, b) => b.traceCount - a.traceCount);
}

const SESSION_ATTRIBUTE_KEYS = [
  "sessionId",
  "session_id",
  "conversationId",
  "conversation_id",
  "threadId",
  "thread_id",
] as const;

const TOOL_CALL_PATTERN = /tool[_\s.-]*(call|invoke|invocation)/i;
const TOOL_STEP_PATTERN = /tool[_\s.-]*step|step[_\s.-]*tool/i;

function isToolSpan(span: DashboardSpan) {
  const kind = (span.attributes["openinference.span.kind"] ?? "").toLowerCase();
  if (kind === "tool") return true;
  if (span.operationName.startsWith("tool.")) return true;
  return TOOL_CALL_PATTERN.test(span.operationName);
}

function toolNameFromSpan(span: DashboardSpan) {
  if (span.operationName.startsWith("tool.")) {
    return span.operationName.slice("tool.".length) || span.operationName;
  }
  return span.operationName;
}

export function extractToolNamesFromDetail(
  detail: DashboardTraceDetail,
): string[] {
  const names: string[] = [];
  for (const span of detail.spans) {
    if (!isToolSpan(span)) continue;
    const name = toolNameFromSpan(span).trim();
    if (name.length === 0) continue;
    names.push(name);
  }
  return names;
}

function findSessionIdInAttributes(attributes: Record<string, string>) {
  for (const key of SESSION_ATTRIBUTE_KEYS) {
    const value = attributes[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }

  for (const [key, value] of Object.entries(attributes)) {
    if (typeof value !== "string" || value.trim().length === 0) {
      continue;
    }

    if (/session|conversation|thread/i.test(key)) {
      return value;
    }
  }

  return null;
}

function spanContainsPattern(span: DashboardSpan, pattern: RegExp) {
  if (pattern.test(span.operationName)) {
    return true;
  }

  for (const [key, value] of Object.entries(span.attributes)) {
    if (pattern.test(key) || pattern.test(value)) {
      return true;
    }
  }

  for (const event of span.events) {
    if (pattern.test(event.name)) {
      return true;
    }
  }

  return false;
}

function countToolStepEvents(detail: DashboardTraceDetail) {
  return detail.spans.reduce((total, span) => {
    const stepEvents = span.events.filter((event) =>
      TOOL_STEP_PATTERN.test(event.name),
    ).length;
    return total + stepEvents;
  }, 0);
}

function extractTraceDetailMetrics(
  detail: DashboardTraceDetail,
  fallbackTrace: ObservabilityTrace,
): TraceDetailMetrics {
  const spanCount = Math.max(
    fallbackTrace.spanCount,
    detail.spanCount || 0,
    detail.spans.length,
  );

  const sessionId =
    detail.spans
      .map((span) => findSessionIdInAttributes(span.attributes))
      .find((value) => typeof value === "string" && value.trim().length > 0) ??
    fallbackTrace.sessionId;

  const toolCallsFromDetail = detail.spans.filter((span) =>
    isToolSpan(span),
  ).length;
  const toolStepsFromSpans = detail.spans.filter((span) =>
    spanContainsPattern(span, TOOL_STEP_PATTERN),
  ).length;
  const toolStepsFromEvents = countToolStepEvents(detail);

  return {
    sessionId,
    spanCount,
    toolCalls: Math.max(toolCallsFromDetail, fallbackTrace.toolCalls.length),
    toolSteps: toolStepsFromSpans + toolStepsFromEvents,
  };
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
) {
  if (items.length === 0) {
    return;
  }

  const cappedLimit = Math.max(1, Math.min(limit, items.length));
  let index = 0;

  async function next() {
    while (true) {
      const currentIndex = index;
      index += 1;

      if (currentIndex >= items.length) {
        return;
      }

      await worker(items[currentIndex]);
    }
  }

  await Promise.all(Array.from({ length: cappedLimit }, () => next()));
}

export async function fetchDashboardProjects(
  options: DashboardProjectOptions = {},
  extraHeaders?: HeadersInit,
): Promise<DashboardProjectItem[]> {
  const data = await fetchJson<DashboardProjectsResponse>(
    "/projects",
    {
      limit: options.limit ?? 2000,
      // 30d keeps ClickHouse project-stats bounded; pass lookback:"all" explicitly if needed.
      lookback: options.lookback ?? "30d",
      orgId: options.orgId,
    },
    extraHeaders,
  );

  return data.projects;
}

export type SavedDashboardProject = {
  projectId: string;
  name: string;
  bookmarked: boolean;
  updatedAt: string;
  owner?: string | null;
  // Present only when a key was minted for this create — never re-derivable.
  apiKey?: string;
};

export async function createDashboardProject(input: {
  projectId?: string;
  name: string;
  description?: string;
  orgId?: string;
}) {
  return sendJson<SavedDashboardProject>("/projects", "POST", input);
}

export async function updateDashboardProjectBookmark(
  projectId: string,
  bookmarked: boolean,
) {
  return sendJson<SavedDashboardProject>(
    `/projects/${encodeURIComponent(projectId)}/bookmark`,
    "PATCH",
    { bookmarked },
  );
}

export async function fetchDashboardTraces(
  options: DashboardTracesOptions = {},
  extraHeaders?: HeadersInit,
): Promise<DashboardTraceListItem[]> {
  const data = await fetchJson<DashboardTracesResponse>(
    "/traces",
    {
      limit: options.limit ?? 500,
      lookback: options.lookback ?? "all",
      projectId: options.projectId,
      offset: options.offset ?? 0,
    },
    extraHeaders,
  );

  return data.traces;
}

export async function fetchDashboardTraceDetail(
  traceId: string,
  extraHeaders?: HeadersInit,
): Promise<DashboardTraceDetail> {
  return fetchJson<DashboardTraceDetail>(
    `/traces/${encodeURIComponent(traceId)}`,
    undefined,
    extraHeaders,
  );
}

type DashboardProjectSpansResponse = {
  spans: DashboardProjectSpanListItem[];
  total?: number;
};

export async function fetchDashboardProjectSpans(
  projectId: string,
  options: { lookback?: string; limit?: number; offset?: number } = {},
  extraHeaders?: HeadersInit,
): Promise<{ spans: DashboardProjectSpanListItem[]; total: number }> {
  const data = await fetchJson<DashboardProjectSpansResponse>(
    `/projects/${encodeURIComponent(projectId)}/spans`,
    {
      lookback: options.lookback ?? "all",
      limit: options.limit ?? 10_000,
      offset: options.offset ?? 0,
    },
    extraHeaders,
  );

  return {
    spans: data.spans,
    total: typeof data.total === "number" && Number.isFinite(data.total) ? data.total : 0,
  };
}

export async function fetchDashboardMetrics(): Promise<DashboardMetricItem[]> {
  const { data } = await fetchFirstAvailableJson<unknown>(
    DASHBOARD_METRIC_LIST_PATHS,
  );

  return extractMetricCollection(data)
    .map((metric, index) => normalizeMetricItem(metric, index))
    .filter((metric): metric is DashboardMetricItem => metric !== null)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function fetchDashboardMetricDetail(
  metricId: string,
): Promise<DashboardMetricItem | null> {
  const { data } = await fetchFirstAvailableJson<unknown>(
    DASHBOARD_METRIC_DETAIL_PREFIXES.map(
      (prefix) => `${prefix}/${encodeURIComponent(metricId)}`,
    ),
  );

  return normalizeMetricItem(extractMetricRecord(data), 0);
}

export async function fetchHomeProjects(
  options: { orgId?: string; lookback?: string; limit?: number } = {},
  extraHeaders?: HeadersInit,
) {
  // The home table shows all-time trace counts, so it must not use the 30d default.
  const projects = await fetchDashboardProjects(
    { ...options, lookback: options.lookback ?? "all" },
    extraHeaders,
  );

  return projects.map<Project>((project) => {
    const isSample =
      project.projectId.includes("sample") ||
      project.projectId.includes("demo");
    const created = formatRelativeTime(project.lastActive);

    return {
      id: project.projectId,
      name: project.name,
      isSample,
      logStreams: project.traceCount,
      experiments: project.experimentCount,
      lastModified: formatRelativeTime(project.lastActive),
      created,
      owner: project.owner ?? "—",
      bookmarked: project.bookmarked,
    };
  });
}

export async function fetchProjectObservabilityTraces(
  projectId: string,
  options: { lookback?: string; limit?: number; offset?: number } = {},
  extraHeaders?: HeadersInit,
) {
  const traces = await fetchDashboardTraces(
    {
      projectId,
      lookback: options.lookback ?? "all",
      limit: options.limit ?? 10_000,
      offset: options.offset ?? 0,
    },
    extraHeaders,
  );

  return traces.map(toObservabilityTrace);
}

export async function fetchAllProjectObservabilityTraces(
  projectId: string,
  options: { lookback?: string } = {},
  extraHeaders?: HeadersInit,
) {
  const lookback = options.lookback ?? "all";
  const allTraces: DashboardTraceListItem[] = [];
  let offset = 0;

  while (true) {
    const batch = await fetchDashboardTraces(
      {
        projectId,
        lookback,
        limit: TRACE_LIST_PAGE_SIZE,
        offset,
      },
      extraHeaders,
    );
    allTraces.push(...batch);
    if (batch.length < TRACE_LIST_PAGE_SIZE) {
      break;
    }
    offset += batch.length;
  }

  return allTraces.map(toObservabilityTrace);
}

export async function fetchAllDashboardProjectSpans(
  projectId: string,
  options: { lookback?: string } = {},
  extraHeaders?: HeadersInit,
): Promise<{ spans: DashboardProjectSpanListItem[]; total: number }> {
  const lookback = options.lookback ?? "all";
  const allSpans: DashboardProjectSpanListItem[] = [];
  let offset = 0;
  let total = 0;

  while (true) {
    const result = await fetchDashboardProjectSpans(
      projectId,
      { lookback, limit: SPAN_LIST_PAGE_SIZE, offset },
      extraHeaders,
    );
    allSpans.push(...result.spans);
    total = result.total;
    if (result.spans.length < SPAN_LIST_PAGE_SIZE || allSpans.length >= total) {
      break;
    }
    offset += result.spans.length;
  }

  return { spans: allSpans, total };
}

export async function fetchTraceDetailsAndMetricsForTraces(
  traces: ObservabilityTrace[],
  extraHeaders?: HeadersInit,
): Promise<{
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>;
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
}> {
  const detailMetricsByTraceId: Record<string, TraceDetailMetrics> = {};
  const traceDetailsByTraceId: Record<string, DashboardTraceDetail> = {};

  await runWithConcurrency(traces.slice(0, 250), 10, async (trace) => {
    try {
      const detail = await fetchDashboardTraceDetail(trace.traceId, extraHeaders);
      traceDetailsByTraceId[trace.traceId] = detail;
      detailMetricsByTraceId[trace.traceId] = extractTraceDetailMetrics(
        detail,
        trace,
      );
    } catch {
      detailMetricsByTraceId[trace.traceId] = {
        sessionId: trace.sessionId,
        spanCount: trace.spanCount,
        toolCalls: trace.toolCalls.length,
        toolSteps: 0,
      };
    }
  });

  return {
    detailMetricsByTraceId,
    traceDetailsByTraceId,
  };
}

export async function fetchTraceDetailMetricsForTraces(
  traces: ObservabilityTrace[],
  extraHeaders?: HeadersInit,
): Promise<Record<string, TraceDetailMetrics>> {
  const { detailMetricsByTraceId } =
    await fetchTraceDetailsAndMetricsForTraces(traces, extraHeaders);
  return detailMetricsByTraceId;
}

export function buildObservabilityStreams(
  traces: ObservabilityTrace[],
): ObservabilityStream[] {
  const streams = toObservabilityStreamRows(traces);

  if (streams.length > 0) {
    return streams;
  }

  return [
    {
      id: "all-traces",
      name: "All Traces",
      source: "n/a",
      lastActivity: "No data",
      traceCount: 0,
    },
  ];
}

export function getProjectNameFromId(projectId: string) {
  const formatted = formatProjectName(projectId);
  return formatted.length > 0 ? formatted : projectId;
}

export function filterTracesByStream(
  traces: ObservabilityTrace[],
  streamId: string,
) {
  if (streamId === "all-traces") {
    return traces;
  }

  return traces.filter((trace) => trace.streamId === streamId);
}

export function findTraceById(traces: ObservabilityTrace[], traceId: string) {
  return traces.find((trace) => trace.traceId === traceId) ?? null;
}

export function buildTraceDatasetStats(
  traces: ObservabilityTrace[],
  detailMetricsByTraceId?: Record<string, TraceDetailMetrics>,
): TraceDatasetStats {
  return {
    traces: traces.length,
    sessions: new Set(
      traces.map(
        (trace) =>
          detailMetricsByTraceId?.[trace.traceId]?.sessionId ?? trace.sessionId,
      ),
    ).size,
    spans: traces.reduce(
      (total, trace) =>
        total +
        (detailMetricsByTraceId?.[trace.traceId]?.spanCount ?? trace.spanCount),
      0,
    ),
    toolCalls: traces.reduce(
      (total, trace) =>
        total +
        (detailMetricsByTraceId?.[trace.traceId]?.toolCalls ??
          trace.toolCalls.length),
      0,
    ),
    toolSteps: traces.reduce(
      (total, trace) =>
        total + (detailMetricsByTraceId?.[trace.traceId]?.toolSteps ?? 0),
      0,
    ),
  };
}

export function buildExperimentSummariesFromTraces(
  traces: ObservabilityTrace[],
  detailMetricsByTraceId?: Record<string, TraceDetailMetrics>,
): ExperimentSummary[] {
  const grouped = new Map<
    string,
    {
      model: string;
      traces: ObservabilityTrace[];
      sessions: Set<string>;
      spans: number;
      failures: number;
      toolErrorSamples: number[];
      latestMs: number;
    }
  >();

  for (const trace of traces) {
    const key = trace.model;
    const createdAtMs = Date.parse(trace.createdAt);
    const existing = grouped.get(key);

    if (!existing) {
      grouped.set(key, {
        model: trace.model,
        traces: [trace],
        sessions: new Set([
          detailMetricsByTraceId?.[trace.traceId]?.sessionId ?? trace.sessionId,
        ]),
        spans:
          detailMetricsByTraceId?.[trace.traceId]?.spanCount ?? trace.spanCount,
        failures: trace.status === "error" ? 1 : 0,
        toolErrorSamples:
          trace.toolErrorRate === null || Number.isNaN(trace.toolErrorRate)
            ? []
            : [trace.toolErrorRate],
        latestMs: Number.isNaN(createdAtMs) ? 0 : createdAtMs,
      });
      continue;
    }

    existing.traces.push(trace);
    existing.sessions.add(
      detailMetricsByTraceId?.[trace.traceId]?.sessionId ?? trace.sessionId,
    );
    existing.spans +=
      detailMetricsByTraceId?.[trace.traceId]?.spanCount ?? trace.spanCount;
    if (trace.status === "error") {
      existing.failures += 1;
    }
    if (trace.toolErrorRate !== null && !Number.isNaN(trace.toolErrorRate)) {
      existing.toolErrorSamples.push(trace.toolErrorRate);
    }
    if (!Number.isNaN(createdAtMs) && createdAtMs > existing.latestMs) {
      existing.latestMs = createdAtMs;
    }
  }

  return Array.from(grouped.entries())
    .map(([modelKey, summary], index) => {
      const traceCount = summary.traces.length;
      const failureRate = traceCount > 0 ? summary.failures / traceCount : 0;
      const avgToolErrorRate =
        summary.toolErrorSamples.length > 0
          ? summary.toolErrorSamples.reduce(
              (total, value) => total + value,
              0,
            ) / summary.toolErrorSamples.length
          : 0;
      const score = Math.max(
        0,
        Math.min(1, 1 - failureRate * 0.7 - avgToolErrorRate * 0.3),
      );

      let status: ExperimentSummary["status"] = "completed";
      if (traceCount < 3) {
        status = "running";
      }
      if (summary.failures > 0 && failureRate >= 0.3) {
        status = "failed";
      }

      return {
        id: `exp-${index + 1}-${normalizeStreamId(modelKey)}`,
        name: `${summary.model} evaluation`,
        model: summary.model,
        dataset: "Trace dataset",
        status,
        score,
        traces: traceCount,
        sessions: summary.sessions.size,
        spans: summary.spans,
        createdAt:
          summary.latestMs > 0
            ? new Date(summary.latestMs).toISOString()
            : new Date(0).toISOString(),
      };
    })
    .sort(
      (left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt),
    );
}
