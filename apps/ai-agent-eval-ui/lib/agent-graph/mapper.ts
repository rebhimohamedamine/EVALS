import type { DashboardSpan, DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

import type {
  AgentGraphEdge,
  AgentGraphInsight,
  AgentGraphModel,
  AgentGraphNode,
  AgentGraphNodeKind,
  AgentGraphSpanRef,
} from "./types";

type ClassifiedSpan = {
  span: DashboardSpan;
  kind: AgentGraphNodeKind;
  label: string;
  nodeKey: string;
};

const USER_NODE_ID = "user:User";
const AGENT_NODE_ID = "agent:Agent";
const LLM_NODE_ID = "llm:LLM";
const MAX_SAMPLES = 8;
const MAX_NODES = 12;
const MIN_EDGE_SHARE = 0.02;

const NOISE_LABELS = new Set([
  "tools",
  "datasources",
  "system_prompt",
  "messages",
  "call",
  "query",
  "usage",
  "message_prune_skipped",
  "call.retry",
  "step",
]);

function nodeKey(kind: AgentGraphNodeKind, label: string) {
  return `${kind}:${label}`;
}

function isNoiseLabel(label: string) {
  const trimmed = label.trim();
  if (NOISE_LABELS.has(trimmed)) return true;
  if (/^call\.iteration_/i.test(trimmed)) return true;
  if (/^(variant|review):/i.test(trimmed)) return true;
  if (/^agent\./i.test(trimmed) && trimmed !== "Agent") return true;
  return false;
}

export function classifySpanForMap(
  span: DashboardSpan,
): { kind: AgentGraphNodeKind; label: string } | null {
  const op = span.operationName;
  const attrs = span.attributes ?? {};
  const oiKind = (attrs["openinference.span.kind"] ?? "").toLowerCase();

  if (op === "agent.run" || oiKind === "agent") {
    return { kind: "agent", label: "Agent" };
  }

  if (op === "llm.call" || oiKind === "llm") {
    return { kind: "llm", label: "LLM" };
  }

  if (op.startsWith("tool.") || oiKind === "tool") {
    const label = op.startsWith("tool.") ? op.slice(5) || "tool" : op;
    if (isNoiseLabel(label)) return null;
    return { kind: "tool", label };
  }

  if (op.startsWith("retrieval.") || oiKind === "retriever") {
    const label = op.startsWith("retrieval.") ? op.slice(10) || "retrieval" : op;
    if (isNoiseLabel(label)) return null;
    return { kind: "retrieval", label };
  }

  return null;
}

/** @deprecated use classifySpanForMap — kept for older tests */
export function classifySpan(span: DashboardSpan): { kind: string; label: string } {
  const mapped = classifySpanForMap(span);
  if (mapped) return mapped;
  return { kind: "other", label: span.operationName || "step" };
}

function sortSpans(spans: DashboardSpan[]) {
  return [...spans].sort((a, b) => {
    if (a.startTimeUs !== b.startTimeUs) return a.startTimeUs - b.startTimeUs;
    return a.spanId.localeCompare(b.spanId);
  });
}

function classifySpans(spans: DashboardSpan[]): ClassifiedSpan[] {
  const out: ClassifiedSpan[] = [];
  for (const span of sortSpans(spans)) {
    const mapped = classifySpanForMap(span);
    if (!mapped) continue;
    out.push({
      span,
      kind: mapped.kind,
      label: mapped.label,
      nodeKey: nodeKey(mapped.kind, mapped.label),
    });
  }
  return out;
}

function dedupeConsecutive(sequence: ClassifiedSpan[]) {
  const out: ClassifiedSpan[] = [];
  for (const item of sequence) {
    const prev = out[out.length - 1];
    if (prev && prev.nodeKey === item.nodeKey) continue;
    out.push(item);
  }
  return out;
}

function ensureNode(
  nodes: Map<string, AgentGraphNode>,
  key: string,
  kind: AgentGraphNodeKind,
  label: string,
) {
  const existing = nodes.get(key);
  if (existing) return existing;
  const created: AgentGraphNode = {
    id: key,
    kind,
    label,
    count: 0,
    errorCount: 0,
    totalDurationMs: 0,
    sampleSpanIds: [],
    sampleTraceIds: [],
  };
  nodes.set(key, created);
  return created;
}

function bumpNode(
  nodes: Map<string, AgentGraphNode>,
  classified: ClassifiedSpan,
  traceId: string,
) {
  const node = ensureNode(nodes, classified.nodeKey, classified.kind, classified.label);
  node.count += 1;
  node.totalDurationMs += classified.span.durationMs;
  if (classified.span.status === "error") node.errorCount += 1;
  if (node.sampleSpanIds.length < MAX_SAMPLES) {
    node.sampleSpanIds.push(classified.span.spanId);
  }
  if (node.sampleTraceIds.length < MAX_SAMPLES && !node.sampleTraceIds.includes(traceId)) {
    node.sampleTraceIds.push(traceId);
  }
}

function bumpEdge(
  edges: Map<string, AgentGraphEdge>,
  source: string,
  target: string,
  errored: boolean,
) {
  if (source === target) return;
  const id = `${source}->${target}`;
  const existing = edges.get(id);
  if (existing) {
    existing.weight += 1;
    if (errored) existing.errorCount += 1;
    return;
  }
  edges.set(id, {
    id,
    source,
    target,
    weight: 1,
    errorCount: errored ? 1 : 0,
  });
}

function walkSequentialEdges(edges: Map<string, AgentGraphEdge>, sequence: ClassifiedSpan[]) {
  for (let index = 0; index < sequence.length - 1; index += 1) {
    const current = sequence[index];
    const next = sequence[index + 1];
    bumpEdge(edges, current.nodeKey, next.nodeKey, next.span.status === "error");
  }
}

function fallbackFromTrace(
  trace: ObservabilityTrace,
  nodes: Map<string, AgentGraphNode>,
  edges: Map<string, AgentGraphEdge>,
) {
  ensureNode(nodes, USER_NODE_ID, "user", "User").count += 1;
  const agent = ensureNode(nodes, AGENT_NODE_ID, "agent", "Agent");
  agent.count += 1;
  agent.totalDurationMs += trace.durationMs;
  if (trace.status === "error") agent.errorCount += 1;
  if (agent.sampleTraceIds.length < MAX_SAMPLES) agent.sampleTraceIds.push(trace.traceId);
  bumpEdge(edges, USER_NODE_ID, AGENT_NODE_ID, trace.status === "error");

  let previous = AGENT_NODE_ID;
  if (trace.model) {
    const llm = ensureNode(nodes, LLM_NODE_ID, "llm", "LLM");
    llm.count += 1;
    if (llm.sampleTraceIds.length < MAX_SAMPLES) llm.sampleTraceIds.push(trace.traceId);
    bumpEdge(edges, previous, LLM_NODE_ID, false);
    previous = LLM_NODE_ID;
  }

  const seenTools = new Set<string>();
  for (const toolName of trace.toolCalls) {
    const label = toolName.trim() || "tool";
    if (isNoiseLabel(label) || seenTools.has(label)) continue;
    seenTools.add(label);
    const toolKey = nodeKey("tool", label);
    const tool = ensureNode(nodes, toolKey, "tool", label);
    tool.count += 1;
    if (tool.sampleTraceIds.length < MAX_SAMPLES) tool.sampleTraceIds.push(trace.traceId);
    bumpEdge(edges, previous, toolKey, false);
    previous = toolKey;
  }
}

function findDominantPath(nodes: AgentGraphNode[], edges: AgentGraphEdge[]): string[] {
  if (nodes.length === 0) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = new Map<string, AgentGraphEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge);
    outgoing.set(edge.source, list);
  }

  const start = byId.has(USER_NODE_ID) ? USER_NODE_ID : nodes[0]?.id;
  if (!start) return [];

  const path = [start];
  const visited = new Set([start]);
  let current = start;
  while (true) {
    const options = (outgoing.get(current) ?? [])
      .filter((edge) => !visited.has(edge.target))
      .sort((a, b) => b.weight - a.weight);
    const next = options[0];
    if (!next) break;
    path.push(next.target);
    visited.add(next.target);
    current = next.target;
    if (path.length >= MAX_NODES) break;
  }
  return path;
}

function pathShare(path: string[], edges: AgentGraphEdge[], traceCount: number) {
  if (path.length < 2 || traceCount <= 0) return 0;
  let minWeight = Number.POSITIVE_INFINITY;
  for (let index = 0; index < path.length - 1; index += 1) {
    const edge = edges.find(
      (item) => item.source === path[index] && item.target === path[index + 1],
    );
    if (!edge) return 0;
    minWeight = Math.min(minWeight, edge.weight);
  }
  if (!Number.isFinite(minWeight)) return 0;
  return Math.min(1, minWeight / traceCount);
}

function findHotspot(nodes: AgentGraphNode[]) {
  const candidates = nodes
    .filter((node) => node.kind === "tool" || node.kind === "retrieval" || node.kind === "llm")
    .filter((node) => node.errorCount > 0)
    .map((node) => ({
      label: node.label,
      errorRate: node.count > 0 ? node.errorCount / node.count : 0,
      errorCount: node.errorCount,
    }))
    .sort((a, b) => b.errorRate - a.errorRate || b.errorCount - a.errorCount);
  return candidates[0] ?? null;
}

export function buildInsight(
  nodes: AgentGraphNode[],
  edges: AgentGraphEdge[],
  traceCount: number,
  hiddenEdgeCount = 0,
): AgentGraphInsight {
  const dominantPath = findDominantPath(nodes, edges);
  const share = pathShare(dominantPath, edges, traceCount);
  const pathLabels = dominantPath
    .map((id) => nodes.find((node) => node.id === id)?.label)
    .filter((label): label is string => Boolean(label) && label !== "User");
  const hotspot = findHotspot(nodes);
  const sharePct = Math.round(share * 100);
  const pathText = pathLabels.length > 0 ? pathLabels.join(" → ") : "no clear path yet";
  const hotspotText =
    hotspot && hotspot.errorRate >= 0.05
      ? ` · ${Math.round(hotspot.errorRate * 100)}% fail on ${hotspot.label}`
      : "";

  return {
    summary:
      traceCount > 0
        ? `${sharePct}% of runs follow: ${pathText}${hotspotText}`
        : "No traces loaded yet.",
    dominantPath,
    pathShare: share,
    hotspotLabel: hotspot?.label ?? null,
    hotspotErrorRate: hotspot?.errorRate ?? 0,
    traceCount,
    hiddenEdgeCount,
  };
}

export function simplifyAgentMap(
  nodes: AgentGraphNode[],
  edges: AgentGraphEdge[],
  traceCount: number,
): { nodes: AgentGraphNode[]; edges: AgentGraphEdge[]; hiddenEdgeCount: number } {
  const maxWeight = edges.reduce((max, edge) => Math.max(max, edge.weight), 0);
  const threshold = Math.max(1, Math.ceil(Math.max(maxWeight, traceCount) * MIN_EDGE_SHARE));

  const keptEdges = edges.filter((edge) => {
    const errorRate = edge.weight > 0 ? edge.errorCount / edge.weight : 0;
    return edge.weight >= threshold || errorRate >= 0.1;
  });
  const hiddenEdgeCount = Math.max(0, edges.length - keptEdges.length);

  const referenced = new Set<string>();
  for (const edge of keptEdges) {
    referenced.add(edge.source);
    referenced.add(edge.target);
  }
  referenced.add(USER_NODE_ID);
  referenced.add(AGENT_NODE_ID);

  const ranked = [...nodes]
    .filter((node) => referenced.has(node.id) || node.errorCount > 0)
    .sort((a, b) => {
      const aKeep = a.id === USER_NODE_ID || a.id === AGENT_NODE_ID || a.id === LLM_NODE_ID ? 1 : 0;
      const bKeep = b.id === USER_NODE_ID || b.id === AGENT_NODE_ID || b.id === LLM_NODE_ID ? 1 : 0;
      if (aKeep !== bKeep) return bKeep - aKeep;
      return b.count - a.count || a.label.localeCompare(b.label);
    })
    .slice(0, MAX_NODES);

  const keptIds = new Set(ranked.map((node) => node.id));
  const finalEdges = keptEdges
    .filter((edge) => keptIds.has(edge.source) && keptIds.has(edge.target))
    .sort((a, b) => b.weight - a.weight);

  return {
    nodes: ranked,
    edges: finalEdges,
    hiddenEdgeCount,
  };
}

function ingestTrace(
  trace: ObservabilityTrace,
  detail: DashboardTraceDetail | undefined,
  nodes: Map<string, AgentGraphNode>,
  edges: Map<string, AgentGraphEdge>,
) {
  if (!detail || detail.spans.length === 0) {
    fallbackFromTrace(trace, nodes, edges);
    return 0;
  }

  const classified = dedupeConsecutive(classifySpans(detail.spans));
  for (const item of classified) {
    bumpNode(nodes, item, trace.traceId);
  }

  ensureNode(nodes, USER_NODE_ID, "user", "User").count += 1;
  const agent = classified.find((item) => item.kind === "agent");
  if (agent) {
    bumpEdge(edges, USER_NODE_ID, agent.nodeKey, agent.span.status === "error");
  } else {
    ensureNode(nodes, AGENT_NODE_ID, "agent", "Agent").count += 1;
    bumpEdge(edges, USER_NODE_ID, AGENT_NODE_ID, trace.status === "error");
  }

  const flow = classified.filter((item) => item.kind !== "agent");
  if (agent && flow[0]) {
    bumpEdge(edges, agent.nodeKey, flow[0].nodeKey, flow[0].span.status === "error");
  }
  walkSequentialEdges(edges, flow);
  return classified.length;
}

export function buildAgentMap(
  traces: ObservabilityTrace[],
  detailsByTraceId: Record<string, DashboardTraceDetail>,
): AgentGraphModel {
  const nodes = new Map<string, AgentGraphNode>();
  const edges = new Map<string, AgentGraphEdge>();
  let spanCount = 0;

  for (const trace of traces) {
    spanCount += ingestTrace(trace, detailsByTraceId[trace.traceId], nodes, edges);
  }

  const simplified = simplifyAgentMap([...nodes.values()], [...edges.values()], traces.length);
  const insight = buildInsight(
    simplified.nodes,
    simplified.edges,
    traces.length,
    simplified.hiddenEdgeCount,
  );

  return {
    nodes: simplified.nodes,
    edges: simplified.edges,
    spanCount,
    traceCount: traces.length,
    insight,
  };
}

/** Alias used by older call sites / tests */
export function buildAggregateGraph(
  traces: ObservabilityTrace[],
  detailsByTraceId: Record<string, DashboardTraceDetail>,
) {
  return buildAgentMap(traces, detailsByTraceId);
}

export function collectNodeSpanRefs(
  node: AgentGraphNode,
  traces: ObservabilityTrace[],
  detailsByTraceId: Record<string, DashboardTraceDetail>,
): AgentGraphSpanRef[] {
  const refs: AgentGraphSpanRef[] = [];
  const preferred = new Set(node.sampleTraceIds);
  const orderedTraceIds = [
    ...preferred,
    ...traces.map((trace) => trace.traceId).filter((id) => !preferred.has(id)),
  ];

  for (const traceId of orderedTraceIds) {
    const detail = detailsByTraceId[traceId];
    if (!detail) continue;
    for (const span of detail.spans) {
      const mapped = classifySpanForMap(span);
      if (!mapped) continue;
      if (nodeKey(mapped.kind, mapped.label) !== node.id) continue;
      refs.push({
        traceId,
        spanId: span.spanId,
        operationName: span.operationName,
        status: span.status,
        durationMs: span.durationMs,
        label: mapped.label,
        kind: mapped.kind,
        input: span.attributes?.["input.value"],
        output: span.attributes?.["output.value"],
      });
      if (refs.length >= MAX_SAMPLES) return refs;
    }
  }

  return refs;
}

export function collectFailingTraceIds(
  node: AgentGraphNode,
  detailsByTraceId: Record<string, DashboardTraceDetail>,
): string[] {
  const failing: string[] = [];
  for (const traceId of node.sampleTraceIds) {
    const detail = detailsByTraceId[traceId];
    if (!detail) continue;
    const hasError = detail.spans.some((span) => {
      const mapped = classifySpanForMap(span);
      return (
        mapped &&
        nodeKey(mapped.kind, mapped.label) === node.id &&
        span.status === "error"
      );
    });
    if (hasError) failing.push(traceId);
  }
  return failing;
}
