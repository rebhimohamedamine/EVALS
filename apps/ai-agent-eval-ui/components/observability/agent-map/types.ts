// A route stop only ever renders as one of these three (retrieval nodes are
// visually folded into "tool" — see `toStopKind` in build-route.ts).
export type RouteStopKind = "agent" | "llm" | "tool";

export type RouteMetricMode = "runs" | "failures" | "latency" | "cost";

export type RouteStop = {
  id: string;
  kind: RouteStopKind;
  label: string;
  calls: number;
  failureCount: number;
  failureRate: number;
  /** null only if the node was never timed — real nodes always have this. */
  avgLatencyMs: number | null;
  /** Always null today — no per-node cost exists anywhere in the data model. */
  avgCostUsd: number | null;
};

export type RouteChip = {
  id: string;
  fromStopId: string;
  toStopId: string;
  /** Share of runs that reached `fromStopId` and continued on to `toStopId`. */
  pct: number;
};

export type RouteSkip = {
  id: string;
  fromStopId: string;
  overStopId: string;
  toStopId: string;
  pct: number;
  label: string;
};

export type RouteEndedBranch = {
  id: string;
  afterStopId: string;
  pct: number;
};

export type OtherRoute = {
  id: string;
  labels: string[];
  share: number;
  count: number;
};

export type AgentRoute = {
  stops: RouteStop[];
  chips: RouteChip[];
  skips: RouteSkip[];
  endedBranches: RouteEndedBranch[];
  otherRoutes: OtherRoute[];
  otherRoutesShare: number;
  otherRoutesCount: number;
  moreRoutesCount: number;
  dominantShare: number;
  dominantCount: number;
  traceCount: number;
};

export type InsightRow = {
  id: string;
  icon: "alert" | "clock" | "fork";
  headline: string;
  detail: string;
  metric: string;
  alert?: boolean;
  nodeId?: string;
};

export type SummaryCell = {
  key: string;
  label: string;
  value: string;
  sub: string;
  alert?: boolean;
  deltaLabel?: string | null;
  deltaAlert?: boolean;
};
