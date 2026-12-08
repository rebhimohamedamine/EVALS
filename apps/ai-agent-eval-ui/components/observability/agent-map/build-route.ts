import type { AgentGraphEdge, AgentGraphModel, AgentGraphNode } from "@/lib/agent-graph/types";
import { nodesForPath } from "@/lib/agent-graph/path-flow";
import type { AgentRoute, OtherRoute, RouteEndedBranch, RouteSkip, RouteStop, RouteStopKind } from "./types";

const ENDED_THRESHOLD = 0.005;
const MAX_OTHER_ROUTES = 4;

function toStopKind(kind: AgentGraphNode["kind"]): RouteStopKind {
  return kind === "retrieval" ? "tool" : (kind as RouteStopKind);
}

function avgMs(node: AgentGraphNode) {
  return node.count > 0 ? node.totalDurationMs / node.count : null;
}

function toStop(node: AgentGraphNode): RouteStop {
  return {
    id: node.id,
    kind: toStopKind(node.kind),
    label: node.label,
    calls: node.count,
    failureCount: node.errorCount,
    failureRate: node.count > 0 ? node.errorCount / node.count : 0,
    avgLatencyMs: avgMs(node),
    // No per-node cost is ever attributed in the data model — flagged gap.
    avgCostUsd: null,
  };
}

function edgeBetween(edges: AgentGraphEdge[], source: string, target: string) {
  return edges.find((edge) => edge.source === source && edge.target === target);
}

export function buildAgentRoute(model: AgentGraphModel): AgentRoute {
  const dominant = model.insight.commonPaths[0];
  const pathNodes = nodesForPath(model, dominant?.id ?? null).filter((node) => node.kind !== "user");
  const stops = pathNodes.map(toStop);

  const chips: AgentRoute["chips"] = [];
  const skips: RouteSkip[] = [];
  const endedBranches: RouteEndedBranch[] = [];

  for (let index = 0; index < pathNodes.length - 1; index += 1) {
    const from = pathNodes[index]!;
    const to = pathNodes[index + 1]!;
    const edge = edgeBetween(model.edges, from.id, to.id);
    const pct = from.count > 0 ? (edge?.weight ?? 0) / from.count : 0;
    chips.push({ id: `${from.id}->${to.id}`, fromStopId: from.id, toStopId: to.id, pct: Math.min(1, pct) });

    // Skip: a direct edge from this stop to the one two steps ahead, bypassing `to`.
    const after = pathNodes[index + 2];
    if (after) {
      const skipEdge = edgeBetween(model.edges, from.id, after.id);
      if (skipEdge && skipEdge.weight > 0) {
        const skipPct = from.count > 0 ? skipEdge.weight / from.count : 0;
        if (skipPct >= ENDED_THRESHOLD) {
          skips.push({
            id: `${from.id}=>${after.id}`,
            fromStopId: from.id,
            overStopId: to.id,
            toStopId: after.id,
            pct: skipPct,
            label: `${(skipPct * 100).toFixed(1)}% skip ${to.label}`,
          });
        }
      }
    }

    // Ended: share of runs reaching `from` that never continue to any node at all.
    const outgoingWeight = model.edges
      .filter((edgeItem) => edgeItem.source === from.id)
      .reduce((sum, edgeItem) => sum + edgeItem.weight, 0);
    const endedPct = from.count > 0 ? Math.max(0, 1 - outgoingWeight / from.count) : 0;
    if (endedPct >= ENDED_THRESHOLD) {
      endedBranches.push({ id: `ended:${from.id}`, afterStopId: from.id, pct: endedPct });
    }
  }

  const traceCount = model.traceCount;
  const dominantShare = dominant?.share ?? model.insight.pathShare;
  const dominantCount = dominant?.count ?? Math.round(dominantShare * traceCount);

  const otherRanked = model.insight.commonPaths.slice(1, 1 + MAX_OTHER_ROUTES);
  const otherRoutes: OtherRoute[] = otherRanked.map((path) => ({
    id: path.id,
    labels: path.labels,
    share: path.share,
    count: path.count,
  }));

  const otherRoutesShare = Math.max(0, 1 - dominantShare);
  const otherRoutesCount = Math.max(0, traceCount - dominantCount);
  const moreRoutesCount = Math.max(0, model.insight.uniquePathCount - 1 - otherRoutes.length);

  return {
    stops,
    chips,
    skips,
    endedBranches,
    otherRoutes,
    otherRoutesShare,
    otherRoutesCount,
    moreRoutesCount,
    dominantShare,
    dominantCount,
    traceCount,
  };
}
