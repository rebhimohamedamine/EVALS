import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Settings2 } from "lucide-react";

import { TraceDetailsWorkspace } from "@/components/observability/TraceDetailsWorkspace";
import type {
  MetricResultValue,
  MetricResultValues,
} from "@/components/observability/metric-results";
import { Button } from "@/components/ui/button";
import {
  fetchObservabilityMetricResults,
  type ObservabilityMetricResult,
} from "@/lib/api/evaluation";
import {
  fetchProjectObservabilityTraces,
  fetchTraceDetailMetricsForTraces,
  fetchTraceDetailsAndMetricsForTraces,
  findTraceById,
  getProjectNameFromId,
} from "@/lib/api/dashboard";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

function formatComputedMetric(metric: ObservabilityMetricResult) {
  if (metric.kind === "measurement" || metric.kind === "classification") {
    const value = metric.value ?? metric.score;
    if (metric.unit === "ms" && typeof value === "number") return `${value.toLocaleString()} ms`;
    if (metric.unit === "usd" && typeof value === "number") return `$${value.toFixed(4)}`;
    if (metric.unit === "ratio" && typeof value === "number") return `${Math.round(value * 100)}%`;
    if (metric.unit === "count") return String(value);
    return String(value);
  }
  return `${Math.round(metric.score * 100)}%`;
}

function metricLabel(metric: string) {
  return metric
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function metricResultValue(
  metric: ObservabilityMetricResult,
  level: "sessions" | "traces" | "spans",
): MetricResultValue {
  return {
    display: formatComputedMetric(metric),
    score: metric.score,
    passed: metric.passed,
    detail: metric.detail,
    labels: metric.labels,
    details: metric.details,
    level: level === "sessions" ? "Session" : level === "traces" ? "Trace" : "Span",
    metricLabel: metricLabel(metric.metric),
    version: metric.labels?.rubric_version ? `v${metric.labels.rubric_version}` : undefined,
  };
}

async function loadMetricValuesByView(projectId: string, extraHeaders: HeadersInit) {
  const values: {
    sessions: MetricResultValues;
    traces: MetricResultValues;
    spans: MetricResultValues;
  } = { sessions: {}, traces: {}, spans: {} };

  try {
    const groups = await Promise.all(
      (["session", "trace", "span"] as const).map(async (level) => ({
        level,
        results: await fetchObservabilityMetricResults(projectId, level, extraHeaders),
      })),
    );

    for (const group of groups) {
      const view = group.level === "session" ? "sessions" : group.level === "trace" ? "traces" : "spans";
      for (const result of group.results) {
        values[view][result.entityId] = Object.fromEntries(
          result.metrics.map((metric) => [metric.metric, metricResultValue(metric, view)]),
        );
      }
    }
  } catch {
    // The inspector remains usable when metrics are not configured or cannot be loaded.
  }

  return values;
}

type TraceDetailsPageProps = {
  params: {
    id: string;
    traceId: string;
  };
  searchParams?: Record<string, string | string[] | undefined>;
};

function getSingleValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }

  return value ?? "";
}

function parseFocus(value: string) {
  if (value === "session" || value === "span" || value === "event") {
    return value;
  }

  return "trace";
}

function parseView(value: string) {
  if (value === "timeline") {
    return "timeline";
  }

  return "messages";
}

export default async function TraceDetailsPage({ params, searchParams = {} }: TraceDetailsPageProps) {
  const forwardedCookie = forwardedCookieHeader();
  let traces = [] as Awaited<ReturnType<typeof fetchProjectObservabilityTraces>>;

  try {
    traces = await fetchProjectObservabilityTraces(params.id, {}, forwardedCookie);
  } catch {
    traces = [];
  }

  const selectedTrace = findTraceById(traces, params.traceId);
  if (!selectedTrace) {
    notFound();
  }

  const requestedSessionId = getSingleValue(searchParams.sessionId).trim();
  const focus = parseFocus(getSingleValue(searchParams.focus).trim());
  const view = parseView(getSingleValue(searchParams.view).trim());
  const activeSpanId = getSingleValue(searchParams.spanId).trim() || null;
  const activeEventKey = getSingleValue(searchParams.eventKey).trim() || null;
  const projectName = getProjectNameFromId(params.id);

  let effectiveSessionId = requestedSessionId || selectedTrace.sessionId;
  let sessionTraces = traces.filter((trace) => trace.sessionId === effectiveSessionId);

  if (requestedSessionId && sessionTraces.length <= 1 && requestedSessionId !== selectedTrace.sessionId) {
    try {
      const detailMetricsByTraceId = await fetchTraceDetailMetricsForTraces(traces, forwardedCookie);
      const matchedByDerivedSession = traces.filter(
        (trace) => (detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId) === requestedSessionId,
      );

      if (matchedByDerivedSession.length > 0) {
        sessionTraces = matchedByDerivedSession;
        effectiveSessionId = requestedSessionId;
      }
    } catch {
      sessionTraces = traces.filter((trace) => trace.sessionId === selectedTrace.sessionId);
      effectiveSessionId = selectedTrace.sessionId;
    }
  }

  if (sessionTraces.length === 0) {
    sessionTraces = [selectedTrace];
    effectiveSessionId = selectedTrace.sessionId;
  }

  const { traceDetailsByTraceId } = await fetchTraceDetailsAndMetricsForTraces(
    sessionTraces,
    forwardedCookie,
  );
  const metricValuesByView = await loadMetricValuesByView(params.id, forwardedCookie);
  const orderedSessionTraces = [...sessionTraces].sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
  );
  const activeTraceIndex = Math.max(
    0,
    orderedSessionTraces.findIndex((trace) => trace.traceId === selectedTrace.traceId),
  );
  const previousTrace = orderedSessionTraces[activeTraceIndex - 1] ?? null;
  const nextTrace = orderedSessionTraces[activeTraceIndex + 1] ?? null;
  const traceQuery = new URLSearchParams({
    sessionId: effectiveSessionId,
    focus: "trace",
    view,
  }).toString();
  return (
    <div className="min-h-[calc(100vh-64px)] bg-white">
      <header className="border-b border-gray-200 bg-white">
        <div className="flex min-h-14 flex-wrap items-center gap-4 px-4 py-2">
          <nav className="flex min-w-0 items-center gap-2 text-sm">
            <Link
              href={`/dashboard/projects/${params.id}/observability/all-traces`}
              className="flex h-8 w-8 shrink-0 items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-gray-900"
              aria-label="Back to logs"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <span className="truncate text-gray-500">{projectName}</span>
            <span className="text-gray-300">›</span>
            <span className="truncate text-gray-500">Log stream</span>
            <span className="text-gray-300">›</span>
            <span className="truncate font-semibold text-gray-950">
              {effectiveSessionId}
            </span>
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <span className="text-sm font-medium text-gray-700">
              Trace {activeTraceIndex + 1} of {orderedSessionTraces.length}
            </span>
            {previousTrace ? (
              <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                <Link
                  href={`/dashboard/projects/${params.id}/traces/${previousTrace.traceId}?${traceQuery}`}
                  aria-label="Previous trace"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Link>
              </Button>
            ) : (
              <Button variant="ghost" size="icon" className="h-8 w-8" disabled>
                <ChevronLeft className="h-4 w-4" />
              </Button>
            )}
            {nextTrace ? (
              <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                <Link
                  href={`/dashboard/projects/${params.id}/traces/${nextTrace.traceId}?${traceQuery}`}
                  aria-label="Next trace"
                >
                  <ChevronRight className="h-4 w-4" />
                </Link>
              </Button>
            ) : (
              <Button variant="ghost" size="icon" className="h-8 w-8" disabled>
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
            <Button asChild size="sm" className="ml-2 h-8 rounded-md bg-[#534AB7] hover:bg-[#463E9F]">
              <Link href={`/dashboard/projects/${params.id}/integrations`}>
                <Settings2 className="mr-2 h-4 w-4" />
                Configure metrics
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <TraceDetailsWorkspace
        projectId={params.id}
        projectName={projectName}
        sessionId={effectiveSessionId}
        traces={sessionTraces}
        traceDetailsByTraceId={traceDetailsByTraceId}
        initialTraceId={selectedTrace.traceId}
        initialSpanId={activeSpanId}
        initialEventKey={activeEventKey}
        initialFocus={focus}
        initialView={view}
        metricValuesByView={metricValuesByView}
      />
    </div>
  );
}
