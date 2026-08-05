import type { EvaluationMetricsConfig } from "../domain/evaluation";
import { resolveRunConfig } from "./config-resolver";

export function completeMetricsConfig(
  metrics: Partial<EvaluationMetricsConfig> = {},
): EvaluationMetricsConfig {
  return {
    sql: metrics.sql ?? [],
    chart: metrics.chart ?? [],
    tool: metrics.tool ?? [],
    overall: metrics.overall ?? [],
    span: metrics.span ?? [],
    trace: metrics.trace ?? [],
    session: metrics.session ?? [],
  };
}

export function resolveBenchmarkMetricsConfig(params: {
  metrics?: Partial<EvaluationMetricsConfig>;
  benchmarkId?: string;
  profileId?: string;
  metricPacks?: string[];
}): EvaluationMetricsConfig {
  const useDefaultProfile =
    !params.benchmarkId &&
    !params.profileId &&
    !params.metricPacks?.length &&
    !params.metrics;

  return resolveRunConfig({
    legacyMetrics: completeMetricsConfig(params.metrics),
    ...(params.benchmarkId ? { benchmarkId: params.benchmarkId } : {}),
    ...(params.profileId
      ? { profileId: params.profileId }
      : useDefaultProfile
        ? { profileId: "default" }
        : {}),
    ...(params.metricPacks ? { metricPacks: params.metricPacks } : {}),
  }).metricConfig;
}
