import type { AgentGraphEdge, AgentGraphModel, AgentGraphNode } from "./types";

export type PathHop = {
  node: AgentGraphNode;
  edgeFromPrev: AgentGraphEdge | null;
  pctFromPrev: number;
};

function pct(weight: number, traceCount: number) {
  return traceCount > 0 ? weight / traceCount : 0;
}

export function nodesForPath(model: AgentGraphModel, pathId: string | null): AgentGraphNode[] {
  const ranked = pathId
    ? model.insight.commonPaths.find((path) => path.id === pathId)
    : model.insight.commonPaths[0];
  const ids = ranked?.nodeIds ?? model.insight.dominantPath;
  return ids
    .map((id) => model.nodes.find((node) => node.id === id))
    .filter((node): node is AgentGraphNode => Boolean(node));
}

export function hopsForPath(model: AgentGraphModel, pathNodes: AgentGraphNode[]): PathHop[] {
  return pathNodes.map((node, index) => {
    const prev = pathNodes[index - 1];
    const edge = prev
      ? model.edges.find((item) => item.source === prev.id && item.target === node.id) ?? null
      : null;
    return {
      node,
      edgeFromPrev: edge,
      pctFromPrev: edge ? pct(edge.weight, model.traceCount) : 1,
    };
  });
}

export function findGraphNode(model: AgentGraphModel, nodeId: string): AgentGraphNode | undefined {
  return model.nodes.find((node) => node.id === nodeId);
}

export type GraphLayoutNode = {
  node: AgentGraphNode;
  x: number;
  y: number;
  width: number;
  height: number;
  onPath: boolean;
  terminal: boolean;
};

export type GraphLayoutEdge = {
  id: string;
  source: string;
  target: string;
  path: string;
  width: number;
  color: string;
  opacity: number;
  onPath: boolean;
  pct: number;
  label: string;
  labelX: number;
  labelY: number;
};

export type PathGraphLayout = {
  nodes: GraphLayoutNode[];
  edges: GraphLayoutEdge[];
  width: number;
  height: number;
};

const NODE_W = 152;
const NODE_H = 64;
const COL_GAP = 80;
const ROW_GAP = 48;
const PAD_X = 24;
const PAD_Y = 28;

function columnRanks(model: AgentGraphModel, pathNodes: AgentGraphNode[]) {
  const rank = new Map<string, number>();
  pathNodes.forEach((node, index) => rank.set(node.id, index));

  const incoming = new Map<string, string[]>();
  for (const node of model.nodes) incoming.set(node.id, []);
  for (const edge of model.edges) incoming.get(edge.target)?.push(edge.source);

  let progress = true;
  while (progress) {
    progress = false;
    for (const node of model.nodes) {
      if (rank.has(node.id)) continue;
      const preds = (incoming.get(node.id) ?? []).filter((id) => rank.has(id));
      if (preds.length === 0) continue;
      rank.set(node.id, Math.max(...preds.map((id) => rank.get(id) ?? 0)) + 1);
      progress = true;
    }
  }

  for (const node of model.nodes) {
    if (!rank.has(node.id)) rank.set(node.id, 0);
  }
  return rank;
}

function curve(x0: number, y0: number, x1: number, y1: number) {
  const dx = Math.max(32, (x1 - x0) * 0.5);
  return `M ${x0} ${y0} C ${x0 + dx} ${y0}, ${x1 - dx} ${y1}, ${x1} ${y1}`;
}

function edgeGeometry(
  source: GraphLayoutNode | undefined,
  target: GraphLayoutNode | undefined,
) {
  const x0 = (source?.x ?? 0) + NODE_W;
  const y0 = (source?.y ?? 0) + NODE_H / 2;
  const x1 = target?.x ?? x0 + COL_GAP;
  const y1 = (target?.y ?? 0) + NODE_H / 2;
  return { x0, y0, x1, y1, path: curve(x0, y0, x1, y1), labelX: (x0 + x1) / 2, labelY: (y0 + y1) / 2 };
}

export function layoutPathGraph(model: AgentGraphModel): PathGraphLayout {
  const pathNodes = nodesForPath(model, model.insight.commonPaths[0]?.id ?? null).filter(
    (node) => node.kind !== "user",
  );
  const pathSet = new Set(pathNodes.map((node) => node.id));
  const pathHops = new Set(
    pathNodes.slice(0, -1).map((node, index) => `${node.id}>${pathNodes[index + 1]?.id}`),
  );
  const visible = model.nodes.filter((node) => node.kind !== "user");
  const visibleIds = new Set(visible.map((node) => node.id));
  const outgoing = new Set(
    model.edges.filter((edge) => visibleIds.has(edge.target)).map((edge) => edge.source),
  );
  const ranks = columnRanks({ ...model, nodes: visible }, pathNodes);
  const maxRank = Math.max(0, ...[...ranks.values()]);
  const maxWeight = Math.max(1, ...model.edges.map((edge) => edge.weight));

  const placed: GraphLayoutNode[] = visible.map((node) => ({
    node,
    x: PAD_X + (ranks.get(node.id) ?? 0) * (NODE_W + COL_GAP),
    y: 0,
    width: NODE_W,
    height: NODE_H,
    onPath: pathSet.has(node.id),
    terminal: !outgoing.has(node.id),
  }));

  const byRank = new Map<number, GraphLayoutNode[]>();
  for (const item of placed) {
    const rank = ranks.get(item.node.id) ?? 0;
    const column = byRank.get(rank) ?? [];
    column.push(item);
    byRank.set(rank, column);
  }

  for (const column of byRank.values()) {
    const spine = column.filter((item) => item.onPath);
    const branch = column
      .filter((item) => !item.onPath)
      .sort((a, b) => b.node.count - a.node.count || a.node.label.localeCompare(b.node.label));

    for (const item of spine) item.y = 0;
    branch.forEach((item, index) => {
      const slot = Math.floor(index / 2) + 1;
      item.y = (index % 2 === 0 ? -1 : 1) * slot * (NODE_H + ROW_GAP);
    });
    if (spine.length === 0) {
      column
        .sort((a, b) => b.node.count - a.node.count || a.node.label.localeCompare(b.node.label))
        .forEach((item, index) => {
          item.y = index * (NODE_H + ROW_GAP);
        });
    }
  }

  const minY = Math.min(...placed.map((item) => item.y), 0);
  for (const item of placed) item.y = item.y - minY + PAD_Y;

  const byId = new Map(placed.map((item) => [item.node.id, item]));
  const edges: GraphLayoutEdge[] = [...model.edges]
    .filter((edge) => byId.has(edge.source) && byId.has(edge.target))
    .sort((a, b) => {
      const aOn = pathHops.has(`${a.source}>${a.target}`) ? 1 : 0;
      const bOn = pathHops.has(`${b.source}>${b.target}`) ? 1 : 0;
      return aOn - bOn || a.weight - b.weight;
    })
    .map((edge) => {
      const source = byId.get(edge.source);
      const target = byId.get(edge.target);
      const onPath = pathHops.has(`${edge.source}>${edge.target}`);
      const share = pct(edge.weight, model.traceCount);
      const ratio = edge.weight / maxWeight;
      const geo = edgeGeometry(source, target);
      const fail = edge.weight > 0 && edge.errorCount / edge.weight >= 0.08;
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        path: geo.path,
        width: onPath ? 12 : 2.25 + ratio * 1.5,
        color: fail ? "#ef4444" : onPath ? "#3b82f6" : "#94a3b8",
        opacity: onPath ? 1 : 0.7,
        onPath,
        pct: share,
        label: `${Math.round(share * 100)}%`,
        labelX: geo.labelX,
        labelY: geo.labelY,
      };
    });

  for (let index = 0; index < pathNodes.length - 1; index += 1) {
    const sourceId = pathNodes[index]?.id;
    const targetId = pathNodes[index + 1]?.id;
    if (!sourceId || !targetId) continue;
    const hop = `${sourceId}>${targetId}`;
    if (edges.some((edge) => edge.source === sourceId && edge.target === targetId)) continue;
    const geo = edgeGeometry(byId.get(sourceId), byId.get(targetId));
    edges.push({
      id: hop,
      source: sourceId,
      target: targetId,
      path: geo.path,
      width: 12,
      color: "#3b82f6",
      opacity: 1,
      onPath: true,
      pct: dominantShare(model),
      label: `${Math.round(dominantShare(model) * 100)}%`,
      labelX: geo.labelX,
      labelY: geo.labelY,
    });
  }

  return {
    nodes: placed,
    edges,
    width: PAD_X * 2 + (maxRank + 1) * NODE_W + maxRank * COL_GAP,
    height: PAD_Y * 2 + Math.max(NODE_H, ...placed.map((item) => item.y + NODE_H)),
  };
}

function dominantShare(model: AgentGraphModel) {
  return model.insight.commonPaths[0]?.share ?? model.insight.pathShare;
}
