export type AlertMetricLevel = "span" | "trace" | "session";

export type AlertAggregation = "average" | "minimum" | "maximum" | "sum" | "count";

export type AlertOperator = "gt" | "gte" | "lt" | "lte" | "eq";

export type AlertCondition = {
  id: string;
  metric: string;
  level: AlertMetricLevel;
  aggregation: AlertAggregation;
  operator: AlertOperator;
  threshold: number;
};

export type AlertRule = {
  id: string;
  projectId: string;
  streamId: string;
  name: string;
  severity: "info" | "warning" | "critical";
  windowMinutes: number;
  enabled: boolean;
  conditions: AlertCondition[];
  createdAt: string;
  updatedAt: string;
};

export type AlertMetricOption = {
  id: string;
  name: string;
  level: AlertMetricLevel;
  unit: string | null;
  kind: string | null;
  source: "project" | "telemetry";
};
