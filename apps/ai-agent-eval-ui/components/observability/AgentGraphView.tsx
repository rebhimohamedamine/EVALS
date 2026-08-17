"use client";

import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Clock3,
  GitFork,
  Info,
  Share2,
  Timer,
  TriangleAlert,
  Workflow,
  X,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { PathFlowExplorer } from "@/components/observability/agent-graph/PathFlowExplorer";
import { pathChipTone } from "@/components/observability/agent-graph/AgentGraphFlowNode";
import {
  buildAgentMap,
  collectFailingTraceIds,
  collectNodeSpanRefs,
} from "@/lib/agent-graph/mapper";
import { findGraphNode } from "@/lib/agent-graph/path-flow";
import type { AgentGraphNode, AgentGraphNodeKind } from "@/lib/agent-graph/types";
import type { DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

type AgentGraphViewProps = {
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
};

function errorRate(node: AgentGraphNode) {
  return node.count > 0 ? node.errorCount / node.count : 0;
}

function avgMs(node: AgentGraphNode) {
  return node.count > 0 ? node.totalDurationMs / node.count : 0;
}

function formatMs(ms: number) {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function formatPct(value: number) {
  if (value > 0 && value < 0.01) return "<1%";
  return `${Math.round(value * 100)}%`;
}

function formatAvgSteps(value: number) {
  if (value === 0) return "0";
  return value.toFixed(1);
}

const CHIP: Record<string, string> = {
  lilac: "border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]",
  blue: "border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]",
  green: "border-[#a7f3d0] bg-[#ecfdf5] text-[#047857]",
  amber: "border-[#fde68a] bg-[#fffbeb] text-[#b45309]",
  gray: "border-slate-200 bg-slate-50 text-slate-600",
};

export function AgentGraphView({ traces, traceDetailsByTraceId }: AgentGraphViewProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showPercent, setShowPercent] = useState(true);
  const [shareState, setShareState] = useState<"idle" | "copied">("idle");

  const model = useMemo(
    () => buildAgentMap(traces, traceDetailsByTraceId),
    [traceDetailsByTraceId, traces],
  );

  const selectedNode = selectedNodeId ? findGraphNode(model, selectedNodeId) : undefined;
  const insight = model.insight;
  const nodeById = useMemo(
    () => new Map(model.nodes.map((node) => [node.id, node])),
    [model.nodes],
  );
  const nodeByLabel = useMemo(
    () => new Map(model.nodes.map((node) => [node.label, node])),
    [model.nodes],
  );

  const failureNodes = useMemo(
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
        .slice(0, 5),
    [model.nodes],
  );

  const bottlenecks = useMemo(() => {
    const rows: { id: string; label: string; detail: string; metric: string; alert?: boolean }[] = [];
    const seen = new Set<string>();
    const fail = [...model.nodes]
      .filter((node) => node.errorCount > 0)
      .sort((a, b) => errorRate(b) - errorRate(a))[0];
    if (fail) {
      seen.add(fail.id);
      rows.push({
        id: fail.id,
        label: fail.label,
        detail: "Highest failure rate in this window",
        metric: `${formatPct(errorRate(fail))} failure rate`,
        alert: true,
      });
    }
    const latency = [...model.nodes]
      .filter((node) => node.kind !== "user" && avgMs(node) > 0 && !seen.has(node.id))
      .sort((a, b) => avgMs(b) - avgMs(a))[0];
    if (latency) {
      seen.add(latency.id);
      rows.push({
        id: latency.id,
        label: latency.label,
        detail: "Highest average latency",
        metric: `${formatMs(avgMs(latency))} avg. latency`,
      });
    }
    const used = [...model.nodes]
      .filter((node) => node.kind !== "user" && !seen.has(node.id))
      .sort((a, b) => b.count - a.count)[0];
    if (used && model.traceCount > 0) {
      rows.push({
        id: used.id,
        label: used.label,
        detail: `Used in ${formatPct(used.count / model.traceCount)} of traces`,
        metric: avgMs(used) > 0 ? `${formatMs(avgMs(used))} avg. latency` : `${used.count.toLocaleString()} calls`,
      });
    }
    return rows;
  }, [model.nodes, model.traceCount]);

  const failingTraceIds = useMemo(() => {
    if (!selectedNode) return [];
    return collectFailingTraceIds(selectedNode, traceDetailsByTraceId);
  }, [selectedNode, traceDetailsByTraceId]);

  const selectedRefs = useMemo(() => {
    if (!selectedNode) return [];
    const refs = collectNodeSpanRefs(selectedNode, traces, traceDetailsByTraceId);
    if (failingTraceIds.length === 0) return refs.slice(0, 3);
    return refs.filter((ref) => ref.status === "error").slice(0, 3);
  }, [failingTraceIds.length, selectedNode, traceDetailsByTraceId, traces]);

  const detailsReady = traces.some((trace) => Boolean(traceDetailsByTraceId[trace.traceId]));
  const maxFailRate = Math.max(...failureNodes.map((node) => errorRate(node)), 0.01);
  const maxToolCount = Math.max(...topTools.map((node) => node.count), 1);
  const lastDiversity = insight.diversity[insight.diversity.length - 1];

  const kpis = [
    {
      key: "traces",
      label: "Total traces",
      value: model.traceCount.toLocaleString(),
      icon: Activity,
      iconClass: "bg-blue-50 text-blue-600",
    },
    {
      key: "dominant",
      label: "Dominant path rate",
      value: formatPct(insight.pathShare),
      icon: GitFork,
      iconClass: "bg-violet-50 text-violet-600",
    },
    {
      key: "unique",
      label: "Unique paths",
      value: insight.uniquePathCount.toLocaleString(),
      icon: Workflow,
      iconClass: "bg-sky-50 text-sky-600",
    },
    {
      key: "steps",
      label: "Avg. steps per trace",
      value: formatAvgSteps(insight.avgSteps),
      icon: Timer,
      iconClass: "bg-violet-50 text-violet-600",
    },
    {
      key: "fail",
      label: "Failure rate",
      value: formatPct(insight.failureRate),
      icon: TriangleAlert,
      iconClass: "bg-red-50 text-red-600",
      alert: insight.failureRate > 0,
    },
  ];

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareState("copied");
      window.setTimeout(() => setShareState("idle"), 1600);
    } catch {
      setShareState("idle");
    }
  }

  return (
    <section className="space-y-4" data-test="agent-graph-view">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[22px] font-semibold tracking-tight text-slate-950">Agent Map</h2>
            <span title="Aggregated execution graph from traces in this window">
              <Info className="h-4 w-4 text-slate-400" />
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            How this agent usually behaves across {model.traceCount.toLocaleString()} traces
          </p>
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#6d5efc] px-3 py-1.5 text-sm font-medium text-white hover:bg-[#5b4ce8]"
          onClick={() => void copyShareLink()}
        >
          <Share2 className="h-3.5 w-3.5" />
          {shareState === "copied" ? "Copied" : "Share"}
        </button>
      </div>

      {traces.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white px-4 py-8 text-sm text-slate-500">
          No traces loaded yet.
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" data-test="agent-map-kpis">
            {kpis.map((kpi) => {
              const Icon = kpi.icon;
              return (
                <article
                  key={kpi.key}
                  className="flex items-start gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                >
                  <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${kpi.iconClass}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[13px] text-slate-500">{kpi.label}</p>
                    <p className={`mt-0.5 text-[22px] font-semibold tabular-nums leading-7 ${kpi.alert ? "text-red-600" : "text-slate-950"}`}>
                      {kpi.value}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>

          {!detailsReady ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Span details still loading — map is using tool lists from trace summaries.
            </p>
          ) : null}

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_280px]">
            <article className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <h3 className="text-[15px] font-semibold text-slate-900">Path Flow</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className={`h-8 rounded-lg border px-2.5 text-xs font-semibold ${
                      showPercent
                        ? "border-blue-200 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                    onClick={() => setShowPercent((value) => !value)}
                  >
                    Show %
                  </button>
                </div>
              </div>
              <PathFlowExplorer
                model={model}
                selectedNodeId={selectedNodeId}
                showPercent={showPercent}
                onSelectNode={setSelectedNodeId}
              />
              {selectedNode ? (
                <div className="border-t border-slate-100 px-5 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        {selectedNode.kind}
                      </p>
                      <h4 className="text-sm font-semibold text-slate-900">{selectedNode.label}</h4>
                    </div>
                    <button
                      type="button"
                      className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
                      aria-label="Close node details"
                      onClick={() => setSelectedNodeId(null)}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <p className="mt-2 text-xs tabular-nums text-slate-600">
                    {selectedNode.count.toLocaleString()} calls · {formatPct(errorRate(selectedNode))} fail ·{" "}
                    {formatMs(avgMs(selectedNode))}
                  </p>
                  {selectedRefs.length > 0 ? (
                    <ul className="mt-2 space-y-1">
                      {selectedRefs.map((ref) => (
                        <li key={`${ref.traceId}:${ref.spanId}`} className="truncate text-[11px] text-slate-500">
                          {ref.traceId.slice(0, 8)}… · {ref.durationMs}ms · {ref.status}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </article>

            <div className="flex flex-col gap-3">
              <article className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]" data-test="agent-map-failures">
                <h3 className="text-[15px] font-semibold text-slate-900">Failure hotspots</h3>
                {failureNodes.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">No failures in this window.</p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {failureNodes.map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          className="w-full text-left"
                          onClick={() => setSelectedNodeId(node.id)}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                            <span className="truncate font-medium text-slate-800">{node.label}</span>
                            <span className="tabular-nums font-semibold text-red-600">{formatPct(errorRate(node))}</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-red-50">
                            <div
                              className="h-full rounded-full bg-red-500"
                              style={{ width: `${Math.max(8, (errorRate(node) / maxFailRate) * 100)}%` }}
                            />
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </article>

              <article className="flex-1 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]" data-test="agent-map-tools">
                <h3 className="text-[15px] font-semibold text-slate-900">Top tools</h3>
                <p className="text-[11px] text-slate-500">by calls</p>
                {topTools.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">No tools observed.</p>
                ) : (
                  <ul className="mt-3 space-y-2.5">
                    {topTools.map((node) => (
                      <li key={node.id}>
                        <button type="button" className="w-full text-left" onClick={() => setSelectedNodeId(node.id)}>
                          <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                            <span className="truncate font-medium text-slate-800">{node.label}</span>
                            <span className="tabular-nums text-slate-500">{node.count.toLocaleString()}</span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-violet-50">
                            <div
                              className="h-full rounded-full bg-[#7c5cfc]"
                              style={{ width: `${Math.max(8, (node.count / maxToolCount) * 100)}%` }}
                            />
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <article className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]" data-test="agent-map-paths">
              <h3 className="text-[15px] font-semibold text-slate-900">Most common paths</h3>
              {insight.commonPaths.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No complete paths yet.</p>
              ) : (
                <ol className="mt-3 space-y-2">
                  {insight.commonPaths.map((path, index) => (
                    <li
                      key={path.id}
                      className={`rounded-xl px-3 py-2.5 ${index === 0 ? "bg-[#eef4ff]" : "bg-slate-50/80"}`}
                    >
                      <div className="flex flex-wrap items-center gap-1">
                        {path.labels.map((label, chipIndex) => {
                          const node = nodeByLabel.get(label) ?? nodeById.get(path.nodeIds[chipIndex + 1] ?? "");
                          const last = chipIndex === path.labels.length - 1;
                          const tone = pathChipTone(node?.kind as AgentGraphNodeKind | undefined, last);
                          return (
                            <span key={`${path.id}-${label}-${chipIndex}`} className="flex items-center gap-1">
                              {chipIndex > 0 ? <span className="text-[10px] text-slate-300">→</span> : null}
                              <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${CHIP[tone]}`}>
                                {label}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                      <p className="mt-1.5 text-right text-[12px] tabular-nums text-slate-500">
                        <span className={`font-semibold ${index === 0 ? "text-blue-700" : "text-slate-700"}`}>
                          {formatPct(path.share)}
                        </span>
                        {" / "}
                        {path.count.toLocaleString()} traces
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </article>

            <article className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]" data-test="agent-map-bottlenecks">
              <h3 className="text-[15px] font-semibold text-slate-900">Bottlenecks</h3>
              {bottlenecks.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No bottleneck signal in this window.</p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {bottlenecks.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        className="flex w-full items-start gap-3 py-3 text-left"
                        onClick={() => setSelectedNodeId(row.id)}
                      >
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                            row.alert ? "bg-red-50 text-red-600" : "bg-amber-50 text-amber-600"
                          }`}
                        >
                          {row.alert ? <AlertTriangle className="h-4 w-4" /> : <Clock3 className="h-4 w-4" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-slate-900">{row.label}</span>
                          <span className="mt-0.5 block text-[12px] text-slate-500">{row.detail}</span>
                        </span>
                        <span className={`shrink-0 text-right text-[12px] font-semibold ${row.alert ? "text-red-600" : "text-slate-700"}`}>
                          {row.metric}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </article>

            <article className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)]" data-test="agent-map-diversity">
              <h3 className="text-[15px] font-semibold text-slate-900">Path diversity over time</h3>
              {insight.diversity.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No dated traces to chart.</p>
              ) : (
                <>
                  <div className="mt-3 h-40">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={insight.diversity} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid vertical={false} stroke="#eef2f7" />
                        <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                        <Tooltip
                          formatter={(value) => [Number(value).toLocaleString(), "Unique paths"]}
                          contentStyle={{ fontSize: 12 }}
                        />
                        <Line type="monotone" dataKey="uniquePaths" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3, fill: "#3b82f6" }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  {lastDiversity ? (
                    <p className="mt-1 text-right text-[12px] text-slate-500">
                      <span className="font-semibold text-blue-600">{lastDiversity.uniquePaths}</span> unique paths
                    </p>
                  ) : null}
                </>
              )}
            </article>
          </div>
        </>
      )}
    </section>
  );
}
