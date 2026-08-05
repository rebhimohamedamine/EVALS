import type { EvaluationMetricsConfig } from "../domain/evaluation";
import type { NormalizedRunConfig } from "../domain/eval-architecture";
import { BenchmarkRegistry } from "../domain/registries/benchmark.registry";
import { ExtractorRegistry } from "../domain/registries/extractor.registry";
import { MetricPackRegistry } from "../domain/registries/metric-pack.registry";
import { MetricRegistry } from "../domain/registries/metric.registry";
import { ProfileRegistry } from "../domain/registries/profile.registry";

function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

function metricsFromLegacyConfig(config: EvaluationMetricsConfig): string[] {
  return unique([
    ...config.sql,
    ...config.chart,
    ...config.tool,
    ...config.overall,
    ...config.span,
    ...config.trace,
    ...config.session,
  ]);
}

function mergeMetricConfigs(
  configs: Array<Partial<EvaluationMetricsConfig>>,
): EvaluationMetricsConfig {
  return {
    sql: unique(configs.flatMap((config) => config.sql ?? [])),
    chart: unique(configs.flatMap((config) => config.chart ?? [])),
    tool: unique(configs.flatMap((config) => config.tool ?? [])),
    overall: unique(configs.flatMap((config) => config.overall ?? [])),
    span: unique(configs.flatMap((config) => config.span ?? [])),
    trace: unique(configs.flatMap((config) => config.trace ?? [])),
    session: unique(configs.flatMap((config) => config.session ?? [])),
  };
}

export function resolveRunConfig(params: {
  legacyMetrics: EvaluationMetricsConfig;
  metricPacks?: string[];
  profileExtractors?: string[];
  profileId?: string;
  benchmarkId?: string;
}): NormalizedRunConfig {
  const profile = params.profileId
    ? ProfileRegistry.get(params.profileId)
    : undefined;
  const benchmark = params.benchmarkId
    ? BenchmarkRegistry.get(params.benchmarkId)
    : undefined;
  const metricPackIds = unique([
    ...(profile?.metricPacks ?? []),
    ...(benchmark?.metricPacks ?? []),
    ...(params.metricPacks ?? []),
  ]);
  const selectedPacks = metricPackIds.flatMap((id) => {
    const pack = MetricPackRegistry.get(id);
    return pack ? [pack] : [];
  });
  const metricConfig = mergeMetricConfigs([
    params.legacyMetrics,
    ...selectedPacks.map((pack) => pack.metricConfig),
  ]);
  const metrics = metricsFromLegacyConfig(metricConfig);
  const extractors = new Set<string>([
    "toolCalls",
    ...(profile?.extractors ?? []),
    ...(benchmark?.extractors ?? []),
    ...(params.profileExtractors ?? []),
  ]);

  for (const pack of selectedPacks) {
    for (const extractor of pack.extractors ?? []) {
      extractors.add(extractor);
    }
  }

  for (const metricId of metrics) {
    // MetricRegistry.get(id).requires is the authoritative source when a
    // metric is registered (e.g. execution_accuracy and sql_execution_valid both
    // declare requires: ["sql"], same as the sql_* metrics below). The
    // prefix/name checks after it are a fallback for metric IDs that aren't
    // registry-backed (chart_*, tool_*, and the legacy fallback metrics).
    for (const requirement of MetricRegistry.get(metricId)?.requires ?? []) {
      extractors.add(requirement);
    }
    if (metricId.startsWith("sql_")) {
      extractors.add("sql");
    }
    if (metricId === "goal_completion" || metricId === "faithfulness") {
      extractors.add("finalAnswer");
      extractors.add("toolCalls");
    }
    if (metricId.startsWith("tool_")) {
      extractors.add("toolCalls");
    }
    if (metricId.startsWith("chart_")) {
      extractors.add("chart");
    }
  }

  return {
    metrics,
    metricConfig,
    extractors: unique(
      [...extractors].filter((id) => Boolean(ExtractorRegistry.get(id))),
    ),
  };
}
