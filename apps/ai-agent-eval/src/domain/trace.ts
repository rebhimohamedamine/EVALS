import { v4 as uuidv4 } from "uuid";

// ─── Value Objects ────────────────────────────────────────────────────────────

export type TraceId = string & { readonly __brand: "TraceId" };
export type StepId = string & { readonly __brand: "StepId" };

export function newTraceId(): TraceId {
  return uuidv4() as TraceId;
}

export function newStepId(): StepId {
  return uuidv4() as StepId;
}

// ─── Artifacts ───────────────────────────────────────────────────────────────

export type ArtifactType = "table" | "chart" | "image" | "sql" | "text";

export type Artifact = {
  readonly name: string;
  readonly type: ArtifactType;
  readonly mimeType: string; // e.g. 'text/csv', 'image/svg+xml', 'image/png', 'text/sql', 'application/json'
  readonly data: string; // raw text for utf8 types, base64 for binary
  readonly encoding: "utf8" | "base64";
};

// ─── Enums ────────────────────────────────────────────────────────────────────

export type TraceStatus = "running" | "completed" | "failed";
export type StepType =
  | "llm_call"
  | "tool_call"
  | "retrieval"
  | "reasoning"
  | "custom";

/** Where the traffic came from — used to gate monitors/analytics. */
export type TraceOrigin =
  | "application"
  | "evaluation"
  | "simulation"
  | "playground";

export const TRACE_ORIGINS: ReadonlyArray<TraceOrigin> = [
  "application",
  "evaluation",
  "simulation",
  "playground",
];

export function isTraceOrigin(value: unknown): value is TraceOrigin {
  return (
    typeof value === "string" &&
    (TRACE_ORIGINS as ReadonlyArray<string>).includes(value)
  );
}

// ─── Token Usage ──────────────────────────────────────────────────────────────

export type TokenUsage = {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
};

// ─── Trace Step ───────────────────────────────────────────────────────────────

export type TraceStep = {
  readonly id: StepId;
  readonly traceId: TraceId;
  readonly parentId: string | null;
  readonly sequence: number;
  readonly type: StepType;
  readonly name: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly error: string | null;
  readonly latencyMs: number;
  readonly tokenUsage: TokenUsage | null;
  readonly metadata: Record<string, unknown>;
  readonly artifacts: ReadonlyArray<Artifact>;
  readonly startedAt: Date;
  readonly endedAt: Date;
};

// ─── Trace ────────────────────────────────────────────────────────────────────

export type Trace = {
  readonly id: TraceId;
  readonly projectId: string;
  readonly conversationId: string;
  readonly agentVersion: string;
  readonly modelName: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly steps: ReadonlyArray<TraceStep>;
  readonly status: TraceStatus;
  readonly error: string | null;
  readonly totalLatencyMs: number;
  readonly totalTokenUsage: TokenUsage;
  readonly metadata: Record<string, unknown>;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  // SaaS multi-tenant isolation
  readonly apiKey: string;
  // The org this api key actually resolved to at auth time (via the DB-backed
  // api_keys table), when the key carries real scope. Null/undefined for
  // legacy string-keys and unscoped/session callers — those fall back to
  // inferOrgIdForApiKey's legacy chain in postgres-trace.repository.ts.
  // Optional (not just nullable) so existing hand-built Trace fixtures in
  // tests don't all need updating.
  readonly apiKeyOrgId?: string | null;
  /** Defaults to "application" when omitted (legacy rows / fixtures). */
  readonly origin?: TraceOrigin;
};

export function resolveTraceOrigin(
  trace: Pick<Trace, "origin" | "metadata">,
): TraceOrigin {
  if (isTraceOrigin(trace.origin)) return trace.origin;
  const fromMeta = trace.metadata?.["origin"];
  if (isTraceOrigin(fromMeta)) return fromMeta;
  return "application";
}

// ─── Domain Factories ─────────────────────────────────────────────────────────

export type CreateTraceParams = {
  projectId: string;
  conversationId?: string;
  agentVersion: string;
  modelName: string;
  input: unknown;
  metadata?: Record<string, unknown>;
  apiKey: string;
  apiKeyOrgId?: string | null;
  origin?: TraceOrigin;
};

export function createTrace(params: CreateTraceParams): Trace {
  const metadata = params.metadata ?? {};
  const inferredConversationId =
    params.conversationId ??
    (typeof metadata["conversationId"] === "string"
      ? metadata["conversationId"]
      : typeof metadata["conversationSlug"] === "string"
        ? metadata["conversationSlug"]
        : params.projectId);
  const origin: TraceOrigin =
    params.origin ??
    (isTraceOrigin(metadata["origin"]) ? metadata["origin"] : "application");

  return {
    id: newTraceId(),
    projectId: params.projectId,
    conversationId: inferredConversationId,
    agentVersion: params.agentVersion,
    modelName: params.modelName,
    input: params.input,
    output: null,
    steps: [],
    status: "running",
    error: null,
    totalLatencyMs: 0,
    totalTokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    metadata: { ...metadata, origin },
    startedAt: new Date(),
    endedAt: null,
    apiKey: params.apiKey,
    apiKeyOrgId: params.apiKeyOrgId ?? null,
    origin,
  };
}

export type AddStepParams = {
  id?: string;
  parentId?: string | null;
  type: StepType;
  name: string;
  input: unknown;
  output: unknown;
  error?: string | null;
  latencyMs: number;
  tokenUsage?: TokenUsage | null;
  metadata?: Record<string, unknown>;
  artifacts?: Artifact[];
  startedAt: Date;
  endedAt: Date;
};

export function addStepToTrace(trace: Trace, params: AddStepParams): Trace {
  if (trace.status !== "running") {
    throw new TraceDomainError(
      `Cannot add step to a trace with status "${trace.status}". Completed traces are immutable.`,
    );
  }

  const step: TraceStep = {
    id: (params.id ?? newStepId()) as StepId,
    traceId: trace.id,
    parentId: params.parentId ?? null,
    sequence: trace.steps.length,
    type: params.type,
    name: params.name,
    input: params.input,
    output: params.output,
    error: params.error ?? null,
    latencyMs: params.latencyMs,
    tokenUsage: params.tokenUsage ?? null,
    metadata: params.metadata ?? {},
    artifacts: params.artifacts ?? [],
    startedAt: params.startedAt,
    endedAt: params.endedAt,
  };

  const newTokenUsage = accumulateTokenUsage(
    trace.totalTokenUsage,
    params.tokenUsage ?? null,
  );

  return {
    ...trace,
    steps: [...trace.steps, step],
    totalTokenUsage: newTokenUsage,
  };
}

export type CompleteTraceParams = {
  output: unknown;
  metadata?: Record<string, unknown>;
};

export function completeTrace(
  trace: Trace,
  params: CompleteTraceParams,
): Trace {
  if (trace.status !== "running") {
    throw new TraceDomainError(
      `Cannot complete a trace with status "${trace.status}".`,
    );
  }

  const endedAt = new Date();

  return {
    ...trace,
    output: params.output,
    status: "completed",
    endedAt,
    totalLatencyMs: endedAt.getTime() - trace.startedAt.getTime(),
    metadata: { ...trace.metadata, ...(params.metadata ?? {}) },
  };
}

export type FailTraceParams = {
  error: string;
  metadata?: Record<string, unknown>;
};

export function failTrace(trace: Trace, params: FailTraceParams): Trace {
  if (trace.status !== "running") {
    throw new TraceDomainError(
      `Cannot fail a trace with status "${trace.status}".`,
    );
  }

  const endedAt = new Date();

  return {
    ...trace,
    status: "failed",
    error: params.error,
    endedAt,
    totalLatencyMs: endedAt.getTime() - trace.startedAt.getTime(),
    metadata: { ...trace.metadata, ...(params.metadata ?? {}) },
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function accumulateTokenUsage(
  current: TokenUsage,
  incoming: TokenUsage | null,
): TokenUsage {
  if (!incoming) return current;
  return {
    promptTokens: current.promptTokens + incoming.promptTokens,
    completionTokens: current.completionTokens + incoming.completionTokens,
    totalTokens: current.totalTokens + incoming.totalTokens,
  };
}

// ─── Domain Error ─────────────────────────────────────────────────────────────

export class TraceDomainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TraceDomainError";
  }
}
