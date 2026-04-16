import type {
  EvaluationResult,
  EvaluationRun,
} from "../../domain/evaluation";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";

export type EvaluationRunSummary = {
  runId: string;
  datasetId: string;
  agentVersion: string;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
  categoryAvgScores: Record<string, number>;
  categoryPassRates: Record<string, number>;
  overallMetricAvgScores: Record<string, number>;
  overallMetricPassRates: Record<string, number>;
};

function caseScore(result: EvaluationResult): number {
  if (result.metrics.length === 0) return 0;
  const total = result.metrics.reduce((sum, metric) => sum + metric.score, 0);
  return total / result.metrics.length;
}

function casePassed(result: EvaluationResult): boolean {
  if (result.metrics.length === 0) return false;
  return result.metrics.every((metric) => metric.passed);
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function buildCategorySummaries(results: EvaluationResult[]): {
  categoryAvgScores: Record<string, number>;
  categoryPassRates: Record<string, number>;
} {
  const stats = new Map<
    string,
    { count: number; scoreSum: number; passed: number }
  >();

  for (const result of results) {
    for (const metric of result.metrics) {
      const category = metric.category;
      const prev = stats.get(category) ?? { count: 0, scoreSum: 0, passed: 0 };
      prev.count += 1;
      prev.scoreSum += metric.score;
      if (metric.passed) prev.passed += 1;
      stats.set(category, prev);
    }
  }

  const categoryAvgScores: Record<string, number> = {};
  const categoryPassRates: Record<string, number> = {};
  for (const [category, row] of stats.entries()) {
    categoryAvgScores[category] = row.count > 0 ? row.scoreSum / row.count : 0;
    categoryPassRates[category] = row.count > 0 ? row.passed / row.count : 0;
  }
  return { categoryAvgScores, categoryPassRates };
}

function buildOverallMetricSummaries(results: EvaluationResult[]): {
  overallMetricAvgScores: Record<string, number>;
  overallMetricPassRates: Record<string, number>;
} {
  const stats = new Map<
    string,
    { count: number; scoreSum: number; passed: number }
  >();
  for (const result of results) {
    for (const metric of result.metrics) {
      if (metric.category !== "overall") continue;
      const key = metric.metric;
      const prev = stats.get(key) ?? { count: 0, scoreSum: 0, passed: 0 };
      prev.count += 1;
      prev.scoreSum += metric.score;
      if (metric.passed) prev.passed += 1;
      stats.set(key, prev);
    }
  }
  const overallMetricAvgScores: Record<string, number> = {};
  const overallMetricPassRates: Record<string, number> = {};
  for (const [metric, row] of stats.entries()) {
    overallMetricAvgScores[metric] = row.count > 0 ? row.scoreSum / row.count : 0;
    overallMetricPassRates[metric] = row.count > 0 ? row.passed / row.count : 0;
  }
  return { overallMetricAvgScores, overallMetricPassRates };
}

export class ListEvaluationRunSummariesUseCase {
  constructor(
    private readonly evalRepo: EvaluationRepository,
    private readonly datasetRepo: DatasetRepository,
  ) {}

  async execute(params?: {
    datasetId?: string;
    projectId?: string;
    limit?: number;
  }): Promise<EvaluationRunSummary[]> {
    const runs = await this.evalRepo.listRuns(params?.datasetId);
    const allowedDatasetIds =
      params?.projectId && !params?.datasetId
        ? new Set(
            (await this.datasetRepo.listDatasets(params.projectId)).map(
              (d) => d.id,
            ),
          )
        : null;
    const scoped = allowedDatasetIds
      ? runs.filter((run) => allowedDatasetIds.has(run.datasetId))
      : runs;
    const ordered = [...scoped].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const limited =
      params?.limit && params.limit > 0
        ? ordered.slice(0, params.limit)
        : ordered;

    const summaries = await Promise.all(
      limited.map(async (run: EvaluationRun): Promise<EvaluationRunSummary> => {
        if (run.status !== "completed") {
          return {
            runId: run.id,
            datasetId: run.datasetId,
            agentVersion: run.agentVersion,
            status: run.status,
            createdAt: run.createdAt,
            completedAt: run.completedAt,
            totalCases: 0,
            passedCases: 0,
            failedCases: 0,
            passRate: 0,
            avgScore: 0,
            categoryAvgScores: {},
            categoryPassRates: {},
            overallMetricAvgScores: {},
            overallMetricPassRates: {},
          };
        }

        const results = await this.evalRepo.listResults(run.id);
        const totalCases = results.length;
        const passedCases = results.filter(casePassed).length;
        const failedCases = totalCases - passedCases;
        const avgScore = average(results.map(caseScore));
        const passRate = totalCases > 0 ? passedCases / totalCases : 0;
        const { categoryAvgScores, categoryPassRates } =
          buildCategorySummaries(results);
        const { overallMetricAvgScores, overallMetricPassRates } =
          buildOverallMetricSummaries(results);

        return {
          runId: run.id,
          datasetId: run.datasetId,
          agentVersion: run.agentVersion,
          status: run.status,
          createdAt: run.createdAt,
          completedAt: run.completedAt,
          totalCases,
          passedCases,
          failedCases,
          passRate,
          avgScore,
          categoryAvgScores,
          categoryPassRates,
          overallMetricAvgScores,
          overallMetricPassRates,
        };
      }),
    );

    return summaries;
  }
}
