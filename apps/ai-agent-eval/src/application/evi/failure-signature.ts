import type { Trace, TraceStep } from "../../domain/trace";

export type FailureSignature = {
  error_hash?: string;
  failed_step_type?: TraceStep["type"];
  failed_tool_name?: string;
  failed_metric?: string;
  dominant_failure_mode: string;
  status: Trace["status"];
};

function normalizeError(error: string | null | undefined): string | undefined {
  if (!error?.trim()) return undefined;
  return error
    .toLowerCase()
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<uuid>")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function firstErrorStep(trace: Trace): TraceStep | undefined {
  return trace.steps.find((step) => Boolean(step.error)) ?? undefined;
}

export function buildFailureSignature(
  trace: Trace,
  opts?: { failureMode?: string; failedMetric?: string },
): FailureSignature {
  const errorStep = firstErrorStep(trace);
  const toolName =
    errorStep?.type === "tool_call"
      ? typeof errorStep.metadata["tool.name"] === "string"
        ? errorStep.metadata["tool.name"]
        : errorStep.name
      : undefined;

  return {
    error_hash: normalizeError(errorStep?.error ?? trace.error),
    failed_step_type: errorStep?.type,
    failed_tool_name: toolName,
    failed_metric: opts?.failedMetric,
    dominant_failure_mode: opts?.failureMode ?? "unknown",
    status: trace.status,
  };
}

export function signatureKey(signature: FailureSignature): string {
  return [
    signature.dominant_failure_mode,
    signature.failed_step_type ?? "",
    signature.failed_tool_name ?? "",
    signature.error_hash ?? "",
    signature.failed_metric ?? "",
  ].join("|");
}

export function signaturesMatch(
  a: FailureSignature,
  b: FailureSignature,
): boolean {
  if (a.error_hash && b.error_hash && a.error_hash === b.error_hash) {
    return true;
  }
  if (
    a.failed_tool_name &&
    a.failed_tool_name === b.failed_tool_name &&
    a.failed_step_type === b.failed_step_type
  ) {
    return true;
  }
  if (
    a.dominant_failure_mode !== "unknown" &&
    a.dominant_failure_mode === b.dominant_failure_mode &&
    a.failed_step_type &&
    a.failed_step_type === b.failed_step_type
  ) {
    return true;
  }
  return false;
}

export type SimilarFailureMatch = {
  traceId: string;
  status: Trace["status"];
  latencyMs: number;
  startedAt: string;
  error: string | null;
  conversationId: string;
  signature: FailureSignature;
};

export function findSimilarFailures(params: {
  seed: FailureSignature;
  candidates: readonly Trace[];
  excludeTraceId?: string;
  limit?: number;
}): SimilarFailureMatch[] {
  const limit = params.limit ?? 20;
  const matches: SimilarFailureMatch[] = [];

  for (const trace of params.candidates) {
    if (params.excludeTraceId && trace.id === params.excludeTraceId) continue;
    const candidate = buildFailureSignature(trace);
    if (!signaturesMatch(params.seed, candidate)) continue;

    matches.push({
      traceId: trace.id,
      status: trace.status,
      latencyMs: trace.totalLatencyMs,
      startedAt: trace.startedAt.toISOString(),
      error: trace.error,
      conversationId: trace.conversationId,
      signature: candidate,
    });
    if (matches.length >= limit) break;
  }

  return matches;
}

export type FailureCluster = {
  key: string;
  signature: FailureSignature;
  count: number;
  sampleTraceIds: string[];
  affectedSessions: number;
};

export function clusterFailures(params: {
  traces: readonly Trace[];
  minClusterSize?: number;
  limit?: number;
}): FailureCluster[] {
  const minSize = params.minClusterSize ?? 2;
  const limit = params.limit ?? 10;
  const groups = new Map<
    string,
    { signature: FailureSignature; traceIds: string[]; sessions: Set<string> }
  >();

  for (const trace of params.traces) {
    if (trace.status !== "failed" && !trace.error && !trace.steps.some((s) => s.error)) {
      continue;
    }
    const signature = buildFailureSignature(trace, {
      failureMode:
        trace.steps.find((s) => s.error)?.type === "tool_call"
          ? "tool.invalid_args_or_error"
          : trace.error
            ? "system.api_error"
            : "unknown",
    });
    const key = signatureKey(signature);
    const existing = groups.get(key);
    if (existing) {
      existing.traceIds.push(trace.id);
      existing.sessions.add(trace.conversationId);
    } else {
      groups.set(key, {
        signature,
        traceIds: [trace.id],
        sessions: new Set([trace.conversationId]),
      });
    }
  }

  return Array.from(groups.entries())
    .map(([key, value]) => ({
      key,
      signature: value.signature,
      count: value.traceIds.length,
      sampleTraceIds: value.traceIds.slice(0, 5),
      affectedSessions: value.sessions.size,
    }))
    .filter((cluster) => cluster.count >= minSize)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
