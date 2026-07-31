import dagre from "@dagrejs/dagre";
import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";

import type { AgentGraphEdge, AgentGraphModel, AgentGraphNode, AgentGraphNodeKind } from "./types";

export type AgentGraphFlowNodeData = {
  kind: AgentGraphNodeKind;
  label: string;
  count: number;
  errorCount: number;
  totalDurationMs: number;
  errorRate: number;
  onPath: boolean;
};

const NODE_WIDTH = 176;
const NODE_HEIGHT = 64;

function isDominantPathEdge(edge: AgentGraphEdge, dominantPath: string[]) {
  for (let index = 0; index < dominantPath.length - 1; index += 1) {
    if (dominantPath[index] === edge.source && dominantPath[index + 1] === edge.target) {
      return true;
    }
  }
  return false;
}

function edgeStroke(edge: AgentGraphEdge, onPath: boolean) {
  const errorRate = edge.weight > 0 ? edge.errorCount / edge.weight : 0;
  if (errorRate >= 0.08) return "#dc2626";
  if (onPath) return "#0f172a";
  return "#94a3b8";
}

function edgeWidth(edge: AgentGraphEdge, maxWeight: number, onPath: boolean) {
  if (maxWeight <= 1) return onPath ? 3 : 1.5;
  const ratio = edge.weight / maxWeight;
  if (onPath) return Math.max(3, Math.min(8, 3 + ratio * 5));
  return Math.max(1.25, Math.min(3, 1.25 + ratio * 1.5));
}

export function toFlowElements(model: AgentGraphModel): {
  nodes: Node<AgentGraphFlowNodeData>[];
  edges: Edge[];
} {
  const maxWeight = model.edges.reduce((max, edge) => Math.max(max, edge.weight), 1);
  const pathSet = new Set(model.insight.dominantPath);
  const traceCount = Math.max(1, model.traceCount);

  const nodes: Node<AgentGraphFlowNodeData>[] = model.nodes.map((node) => ({
    id: node.id,
    type: "agentGraph",
    position: { x: 0, y: 0 },
    data: {
      kind: node.kind,
      label: node.label,
      count: node.count,
      errorCount: node.errorCount,
      totalDurationMs: node.totalDurationMs,
      errorRate: node.count > 0 ? node.errorCount / node.count : 0,
      onPath: pathSet.has(node.id),
    },
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
  }));

  const edges: Edge[] = model.edges.map((edge) => {
    const pct = Math.round((edge.weight / traceCount) * 100);
    const onPath = isDominantPathEdge(edge, model.insight.dominantPath);
    const color = edgeStroke(edge, onPath);
    const showLabel = onPath || pct >= 10;
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: showLabel ? `${pct}%` : undefined,
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color },
      style: {
        stroke: color,
        strokeWidth: edgeWidth(edge, maxWeight, onPath),
        opacity: onPath ? 1 : 0.28,
      },
      labelStyle: {
        fill: onPath ? "#0f172a" : "#64748b",
        fontSize: onPath ? 12 : 10,
        fontWeight: onPath ? 700 : 500,
      },
      labelBgStyle: { fill: "#ffffff", fillOpacity: 0.92 },
      labelBgPadding: [4, 2] as [number, number],
      labelBgBorderRadius: 4,
    };
  });

  return layoutElements(nodes, edges);
}

function layoutElements(
  nodes: Node<AgentGraphFlowNodeData>[],
  edges: Edge[],
): { nodes: Node<AgentGraphFlowNodeData>[]; edges: Edge[] } {
  if (nodes.length === 0) return { nodes, edges };

  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: "LR", nodesep: 64, ranksep: 110, marginx: 32, marginy: 36 });

  for (const node of nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }

  dagre.layout(graph);

  const layoutedNodes = nodes.map((node) => {
    const position = graph.node(node.id);
    return {
      ...node,
      position: {
        x: position.x - NODE_WIDTH / 2,
        y: position.y - NODE_HEIGHT / 2,
      },
    };
  });

  return { nodes: layoutedNodes, edges };
}

export function findGraphNode(model: AgentGraphModel, nodeId: string): AgentGraphNode | undefined {
  return model.nodes.find((node) => node.id === nodeId);
}
