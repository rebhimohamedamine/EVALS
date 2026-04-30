import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { TraceSessionInspector } from "@/components/observability/TraceSessionInspector";
import { Button } from "@/components/ui/button";
import {
  fetchProjectObservabilityTraces,
  fetchTraceDetailMetricsForTraces,
  fetchTraceDetailsAndMetricsForTraces,
  findTraceById,
  getProjectNameFromId,
} from "@/lib/api/dashboard";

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
  let traces = [] as Awaited<ReturnType<typeof fetchProjectObservabilityTraces>>;

  try {
    traces = await fetchProjectObservabilityTraces(params.id);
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
      const detailMetricsByTraceId = await fetchTraceDetailMetricsForTraces(traces);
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

  const { traceDetailsByTraceId } = await fetchTraceDetailsAndMetricsForTraces(sessionTraces);

  return (
    <div className="space-y-4">
      <Button asChild variant="outline" size="sm" className="w-fit">
        <Link href={`/dashboard/projects/${params.id}/observability/all-traces`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to traces
        </Link>
      </Button>

      <TraceSessionInspector
        projectId={params.id}
        projectName={projectName}
        sessionId={effectiveSessionId}
        traces={sessionTraces}
        traceDetailsByTraceId={traceDetailsByTraceId}
        activeTraceId={selectedTrace.traceId}
        activeSpanId={activeSpanId}
        activeEventKey={activeEventKey}
        focus={focus}
        view={view}
      />
    </div>
  );
}
