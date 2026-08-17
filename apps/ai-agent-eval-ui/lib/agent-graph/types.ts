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
  retryCount: number;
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

export type RankedAgentPath = {
  id: string;
  nodeIds: string[];
  labels: string[];
  count: number;
  share: number;
  errorCount: number;
};

export type PathDiversityPoint = {
  label: string;
  timestamp: number;
  uniquePaths: number;
  traceCount: number;
  failureCount: number;
};

export type AgentGraphInsight = {
  summary: string;
  dominantPath: string[];
  pathShare: number;
  hotspotLabel: string | null;
  hotspotErrorRate: number;
  traceCount: number;
  hiddenEdgeCount: number;
  uniquePathCount: number;
  avgSteps: number;
  failureRate: number;
  commonPaths: RankedAgentPath[];
  diversity: PathDiversityPoint[];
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
