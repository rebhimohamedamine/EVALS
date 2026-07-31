import type { EvaluationResult } from "../../domain/evaluation";

/** Average score per individual metric name, across every metric category — not just "overall". */
export function averageMetricsByName(
  results: readonly EvaluationResult[],
): Record<string, number> {
  const scoresByMetric = new Map<string, number[]>();

  for (const result of results) {
    for (const metric of result.metrics) {
      const scores = scoresByMetric.get(metric.metric) ?? [];
      scores.push(metric.score);
      scoresByMetric.set(metric.metric, scores);
    }
  }

  return Object.fromEntries(
    [...scoresByMetric.entries()].map(([metric, scores]) => [
      metric,
      scores.reduce((sum, score) => sum + score, 0) / scores.length,
    ]),
  );
}
