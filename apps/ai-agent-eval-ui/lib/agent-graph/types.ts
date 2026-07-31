export type AgentGraphNodeKind =
  | "agent"
  | "llm"
  | "tool"
  | "retrieval"
  | "user";

export type AgentGraphNode = {
  id: string;
  kind: AgentGraphNodeKind;
  label: string;
  count: number;
  errorCount: number;
  totalDurationMs: number;
  sampleSpanIds: string[];
  sampleTraceIds: string[];
};

export type AgentGraphEdge = {
  id: string;
  source: string;
  target: string;
  weight: number;
  errorCount: number;
};

export type AgentGraphInsight = {
  summary: string;
  dominantPath: string[];
  pathShare: number;
  hotspotLabel: string | null;
  hotspotErrorRate: number;
  traceCount: number;
  hiddenEdgeCount: number;
};

export type AgentGraphModel = {
  nodes: AgentGraphNode[];
  edges: AgentGraphEdge[];
  spanCount: number;
  traceCount: number;
  insight: AgentGraphInsight;
};

export type AgentGraphSpanRef = {
  traceId: string;
  spanId: string;
  operationName: string;
  status: "ok" | "error";
  durationMs: number;
  label: string;
  kind: AgentGraphNodeKind;
  input?: string;
  output?: string;
};
