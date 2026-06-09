export type MetricResultColumn = {
  key: string;
  label: string;
};

export type MetricResultValue = {
  display: number | string;
  score?: number;
  passed?: boolean;
  detail?: string;
  labels?: Record<string, string>;
  details?: Record<string, unknown>;
  level?: "Session" | "Trace" | "Span";
  metricLabel?: string;
  version?: string;
};

export type MetricResultValues = Record<string, Record<string, MetricResultValue>>;
