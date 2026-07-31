"use client";

import { useState } from "react";

import { TraceSessionInspector } from "@/components/observability/TraceSessionInspector";
import type { MetricResultValues } from "@/components/observability/metric-results";
import type { DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

type InspectorFocus = "session" | "trace" | "span" | "event";
type InspectorView = "messages" | "timeline";

type SelectionState = {
  traceId: string;
  focus: InspectorFocus;
  spanId: string | null;
  eventKey: string | null;
  view: InspectorView;
};

type TraceDetailsWorkspaceProps = {
  projectId: string;
  projectName: string;
  sessionId: string;
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  initialTraceId: string;
  initialFocus: InspectorFocus;
  initialView: InspectorView;
  initialSpanId: string | null;
  initialEventKey: string | null;
  metricValuesByView: {
    sessions: MetricResultValues;
    traces: MetricResultValues;
    spans: MetricResultValues;
  };
};

function syncSelectionUrl(
  projectId: string,
  sessionId: string,
  selection: SelectionState,
) {
  const params = new URLSearchParams();
  params.set("sessionId", sessionId);
  params.set("focus", selection.focus);
  params.set("view", selection.view);
  if (selection.spanId) params.set("spanId", selection.spanId);
  if (selection.eventKey) params.set("eventKey", selection.eventKey);

  const href = `/dashboard/projects/${encodeURIComponent(projectId)}/traces/${encodeURIComponent(selection.traceId)}?${params.toString()}`;
  window.history.replaceState(window.history.state, "", href);
}

export function TraceDetailsWorkspace({
  projectId,
  projectName,
  sessionId,
  traces,
  traceDetailsByTraceId,
  initialTraceId,
  initialFocus,
  initialView,
  initialSpanId,
  initialEventKey,
  metricValuesByView,
}: TraceDetailsWorkspaceProps) {
  const [selection, setSelection] = useState<SelectionState>({
    traceId: initialTraceId,
    focus: initialFocus,
    spanId: initialSpanId,
    eventKey: initialEventKey,
    view: initialView,
  });

  return (
    <TraceSessionInspector
      projectId={projectId}
      projectName={projectName}
      sessionId={sessionId}
      traces={traces}
      traceDetailsByTraceId={traceDetailsByTraceId}
      activeTraceId={selection.traceId}
      activeSpanId={selection.spanId}
      activeEventKey={selection.eventKey}
      focus={selection.focus}
      view={selection.view}
      embedded
      theme="light"
      metricValuesByView={metricValuesByView}
      onSelectionChange={(next) => {
        const updated: SelectionState = {
          traceId: next.traceId,
          focus: next.focus,
          spanId: next.spanId ?? null,
          eventKey: next.eventKey ?? null,
          view: next.view ?? selection.view,
        };
        setSelection(updated);
        syncSelectionUrl(projectId, sessionId, updated);
      }}
    />
  );
}
