import type { AlertAggregation } from "../../domain/alert-rule";

export type AlertWindowSnapshot = {
  sampleCount: number;
  latencyMs: Record<AlertAggregation, number>;
  totalTokens: Record<AlertAggregation, number>;
  errorRate: number;
  successRate: number;
};

export type AlertWindowMetricsQuery = {
  queryWindow(params: {
    projectId: string;
    windowMinutes: number;
    now?: Date;
  }): Promise<AlertWindowSnapshot>;
};

export const CORE_ALERT_METRICS = [
  "latency_ms",
  "total_tokens",
  "error_rate",
  "success_rate",
] as const;

export type CoreAlertMetric = (typeof CORE_ALERT_METRICS)[number];

export function isCoreAlertMetric(metric: string): metric is CoreAlertMetric {
  return (CORE_ALERT_METRICS as readonly string[]).includes(metric);
}

export function emptyWindowSnapshot(): AlertWindowSnapshot {
  const zeros: Record<AlertAggregation, number> = {
    average: 0,
    minimum: 0,
    maximum: 0,
    sum: 0,
    count: 0,
  };
  return {
    sampleCount: 0,
    latencyMs: { ...zeros },
    totalTokens: { ...zeros },
    errorRate: 0,
    successRate: 0,
  };
}

export function snapshotFromCounts(params: {
  sampleCount: number;
  latencyAvg: number;
  latencyMin: number;
  latencyMax: number;
  latencySum: number;
  tokensAvg: number;
  tokensMin: number;
  tokensMax: number;
  tokensSum: number;
  failedCount: number;
  completedCount: number;
}): AlertWindowSnapshot {
  const sampleCount = params.sampleCount;
  if (sampleCount === 0) return emptyWindowSnapshot();
  return {
    sampleCount,
    latencyMs: {
      average: params.latencyAvg,
      minimum: params.latencyMin,
      maximum: params.latencyMax,
      sum: params.latencySum,
      count: sampleCount,
    },
    totalTokens: {
      average: params.tokensAvg,
      minimum: params.tokensMin,
      maximum: params.tokensMax,
      sum: params.tokensSum,
      count: sampleCount,
    },
    errorRate: params.failedCount / sampleCount,
    successRate: params.completedCount / sampleCount,
  };
}

export function readSnapshotMetric(
  snapshot: AlertWindowSnapshot,
  metric: CoreAlertMetric,
  aggregation: AlertAggregation,
): number {
  if (metric === "latency_ms") return snapshot.latencyMs[aggregation];
  if (metric === "total_tokens") return snapshot.totalTokens[aggregation];
  if (metric === "error_rate") return snapshot.errorRate;
  return snapshot.successRate;
}
