export type AlertMetricLevel = "span" | "trace" | "session";

export type AlertAggregation = "average" | "minimum" | "maximum" | "sum" | "count";

export type AlertOperator = "gt" | "gte" | "lt" | "lte" | "eq";

export type AlertTriggerType =
  | "metric.threshold"
  | "eval.score.below"
  | "error.rate.above"
  | "red_team.fail";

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
  triggerType?: AlertTriggerType;
  webhookUrl?: string;
  scoreThreshold?: number;
  conditions: AlertCondition[];
  lastFiredAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type AlertHistoryEntry = {
  id: string;
  ruleId: string;
  projectId: string;
  streamId: string;
  triggerType: AlertTriggerType;
  message: string;
  payload: Record<string, unknown>;
  firedAt: string;
  webhookStatus?: "sent" | "failed" | "skipped";
  webhookError?: string;
};

export type AlertMetricOption = {
  id: string;
  name: string;
  level: AlertMetricLevel;
  unit: string | null;
  kind: string | null;
  source: "project" | "telemetry";
};
