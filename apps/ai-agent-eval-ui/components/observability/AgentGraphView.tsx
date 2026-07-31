"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";

import { AgentGraphCanvas } from "@/components/observability/agent-graph/AgentGraphCanvas";
import {
  buildAgentMap,
  collectFailingTraceIds,
  collectNodeSpanRefs,
} from "@/lib/agent-graph/mapper";
import { findGraphNode } from "@/lib/agent-graph/layout";
import type { AgentGraphNode } from "@/lib/agent-graph/types";
import type { DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

type AgentGraphViewProps = {
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
};

function errorRate(node: AgentGraphNode) {
  return node.count > 0 ? node.errorCount / node.count : 0;
}

export function AgentGraphView({ traces, traceDetailsByTraceId }: AgentGraphViewProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const model = useMemo(
    () => buildAgentMap(traces, traceDetailsByTraceId),
    [traceDetailsByTraceId, traces],
  );

  const selectedNode = selectedNodeId ? findGraphNode(model, selectedNodeId) : undefined;

  const hotspots = useMemo(
    () =>
      [...model.nodes]
        .filter((node) => node.errorCount > 0)
        .sort((a, b) => errorRate(b) - errorRate(a) || b.errorCount - a.errorCount)
        .slice(0, 5),
    [model.nodes],
  );

  const topTools = useMemo(
    () =>
      [...model.nodes]
        .filter((node) => node.kind === "tool" || node.kind === "retrieval")
        .sort((a, b) => b.count - a.count)
        .slice(0, 6),
    [model.nodes],
  );

  const failingTraceIds = useMemo(() => {
    if (!selectedNode) return [];
    return collectFailingTraceIds(selectedNode, traceDetailsByTraceId);
  }, [selectedNode, traceDetailsByTraceId]);

  const selectedRefs = useMemo(() => {
    if (!selectedNode) return [];
    const refs = collectNodeSpanRefs(selectedNode, traces, traceDetailsByTraceId);
    if (failingTraceIds.length === 0) return refs.slice(0, 5);
    return refs.filter((ref) => ref.status === "error").slice(0, 5);
  }, [failingTraceIds.length, selectedNode, traceDetailsByTraceId, traces]);

  const pathLabels = model.insight.dominantPath
    .map((id) => model.nodes.find((node) => node.id === id)?.label)
    .filter((label): label is string => Boolean(label));

  const detailsReady = traces.some((trace) => Boolean(traceDetailsByTraceId[trace.traceId]));

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm" data-test="agent-graph-view">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Agent map</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight text-slate-950">
            How this agent usually behaves
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            Across {model.traceCount.toLocaleString()} traces
            {model.insight.hiddenEdgeCount > 0
              ? ` · ${model.insight.hiddenEdgeCount} rare hops hidden`
              : ""}
          </p>
        </div>
      </div>

      {traces.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">No traces loaded yet.</p>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3.5">
            <p className="text-[15px] font-medium leading-snug text-slate-900" data-test="agent-map-insight">
              {model.insight.summary}
            </p>
            {pathLabels.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {pathLabels.map((label, index) => (
                  <div key={`${label}-${index}`} className="flex items-center gap-1.5">
                    {index > 0 ? <span className="text-slate-300">→</span> : null}
                    <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800">
                      {label}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {!detailsReady ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Span details still loading — map is using tool lists from trace summaries.
            </p>
          ) : null}

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_280px]">
            <AgentGraphCanvas
              model={model}
              selectedNodeId={selectedNodeId}
              onSelectNode={setSelectedNodeId}
            />

            <aside className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              {selectedNode ? (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        {selectedNode.kind}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900">{selectedNode.label}</h3>
                    </div>
                    <button
                      type="button"
                      className="rounded-md p-1 text-slate-500 hover:bg-white hover:text-slate-900"
                      aria-label="Close node details"
                      onClick={() => setSelectedNodeId(null)}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <div className="rounded-lg bg-white px-3 py-2">
                      <dt className="text-xs text-slate-500">Seen</dt>
                      <dd className="font-semibold text-slate-900">
                        {selectedNode.count.toLocaleString()}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-white px-3 py-2">
                      <dt className="text-xs text-slate-500">Errors</dt>
                      <dd className="font-semibold text-slate-900">
                        {selectedNode.errorCount.toLocaleString()}
                        {selectedNode.errorCount > 0
                          ? ` (${Math.round(errorRate(selectedNode) * 100)}%)`
                          : ""}
                      </dd>
                    </div>
                  </dl>

                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {selectedNode.errorCount > 0 ? "Failing samples" : "Recent samples"}
                    </p>
                    {selectedRefs.length === 0 ? (
                      <p className="text-sm text-slate-500">No span samples for this node yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {selectedRefs.map((ref) => (
                          <li
                            key={`${ref.traceId}:${ref.spanId}`}
                            className="rounded-lg border border-slate-200 bg-white p-3 text-sm"
                          >
                            <p className="font-medium text-slate-900">{ref.operationName}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              {ref.traceId.slice(0, 8)}… · {ref.durationMs}ms · {ref.status}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Failure hotspots
                    </p>
                    {hotspots.length === 0 ? (
                      <p className="mt-2 text-sm text-slate-500">No errors in this window.</p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {hotspots.map((node) => (
                          <li key={node.id}>
                            <button
                              type="button"
                              className="flex w-full items-center justify-between rounded-lg bg-white px-3 py-2 text-left text-sm hover:bg-slate-100"
                              onClick={() => setSelectedNodeId(node.id)}
                            >
                              <span className="truncate font-medium text-slate-900">{node.label}</span>
                              <span className="ml-2 shrink-0 font-semibold text-red-600">
                                {Math.round(errorRate(node) * 100)}%
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Top tools
                    </p>
                    {topTools.length === 0 ? (
                      <p className="mt-2 text-sm text-slate-500">No tools observed.</p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {topTools.map((node) => (
                          <li key={node.id}>
                            <button
                              type="button"
                              className="flex w-full items-center justify-between rounded-lg bg-white px-3 py-2 text-left text-sm hover:bg-slate-100"
                              onClick={() => setSelectedNodeId(node.id)}
                            >
                              <span className="truncate font-medium text-slate-900">{node.label}</span>
                              <span className="ml-2 shrink-0 tabular-nums text-slate-500">
                                {node.count.toLocaleString()}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}
    </section>
  );
}
