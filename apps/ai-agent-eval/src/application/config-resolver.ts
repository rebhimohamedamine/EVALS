import type { EvaluationMetricsConfig } from "../domain/evaluation";
import type { NormalizedRunConfig } from "../domain/eval-architecture";
import { ExtractorRegistry } from "../domain/registries/extractor.registry";
import { MetricPackRegistry } from "../domain/registries/metric-pack.registry";
import { MetricRegistry } from "../domain/registries/metric.registry";

function unique(values: Iterable<string>): string[] {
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

export function resolveRunConfig(params: {
  legacyMetrics: EvaluationMetricsConfig;
  metricPacks?: string[];
  profileExtractors?: string[];
}): NormalizedRunConfig {
  const metrics = unique(metricsFromLegacyConfig(params.legacyMetrics));
  const extractors = new Set<string>([
    "toolCalls",
    ...(params.profileExtractors ?? []),
  ]);

  for (const metricPackId of params.metricPacks ?? []) {
    const pack = MetricPackRegistry.get(metricPackId);
    if (!pack) continue;
    for (const metric of pack.metrics) {
      metrics.push(metric);
    }
    for (const extractor of pack.extractors ?? []) {
      extractors.add(extractor);
    }
  }

  for (const metricId of metrics) {
    // MetricRegistry.get(id).requires is the authoritative source when a
    // metric is registered (e.g. execution_accuracy and valid_sql_rate both
    // declare requires: ["sql"], same as the sql_* metrics below). The
    // prefix/name checks after it are a fallback for metric IDs that aren't
    // registry-backed (chart_*, tool_*, and the legacy fallback metrics).
    for (const requirement of MetricRegistry.get(metricId)?.requires ?? []) {
      extractors.add(requirement);
    }
    if (metricId.startsWith("sql_")) {
      extractors.add("sql");
    }
    if (metricId === "task_completion" || metricId === "faithfulness") {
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
    metrics: unique(metrics),
    extractors: unique(
      [...extractors].filter((id) => Boolean(ExtractorRegistry.get(id))),
    ),
  };
}
