import type { EvaluationResult, MetricResult } from "../../domain/evaluation";

export type FailedCaseSummary = {
  exampleId: string;
  averageScore: number;
  failingMetrics: MetricResult[];
};

function isFailed(result: EvaluationResult): boolean {
  return result.metrics.some((metric) => !metric.passed);
}

function averageScore(result: EvaluationResult): number {
  if (result.metrics.length === 0) return 0;
  return (
    result.metrics.reduce((sum, metric) => sum + metric.score, 0) /
    result.metrics.length
  );
}

/** Every failing case, worst-first, capped at `limit`. Shared by list_failed_cases and generate_report. */
export function computeFailedCases(
  results: readonly EvaluationResult[],
  limit: number,
): { totalFailed: number; cases: FailedCaseSummary[] } {
  const failed = results
    .filter(isFailed)
    .map((result) => ({
      exampleId: result.exampleId,
      averageScore: averageScore(result),
      failingMetrics: result.metrics.filter((metric) => !metric.passed),
    }))
    .sort((a, b) => a.averageScore - b.averageScore);

  return { totalFailed: failed.length, cases: failed.slice(0, limit) };
}
