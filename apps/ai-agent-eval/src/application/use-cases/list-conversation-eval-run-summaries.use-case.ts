import type {
  ConversationEvalResult,
  ConversationEvalRun,
} from "../../domain/conversation-eval";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";

export type ConversationEvalRunSummary = {
  runId: string;
  datasetId: string;
  agentVersion: string;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
  totalConversations: number;
  passedConversations: number;
  failedConversations: number;
  passRate: number;
  avgScore: number;
  avgTurns: number;
  turnCategoryAvgScores: Record<string, number>;
  turnCategoryPassRates: Record<string, number>;
  conversationMetricAvgScores: Record<string, number>;
  conversationMetricPassRates: Record<string, number>;
};

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function buildTurnCategorySummaries(results: ConversationEvalResult[]): {
  turnCategoryAvgScores: Record<string, number>;
  turnCategoryPassRates: Record<string, number>;
} {
  const stats = new Map<
    string,
    { count: number; scoreSum: number; passed: number }
  >();

  for (const result of results) {
    for (const turn of result.turns) {
      for (const metric of turn.turnMetrics) {
        if (metric.kind === "measurement") continue;
        const category = metric.category;
        const prev = stats.get(category) ?? { count: 0, scoreSum: 0, passed: 0 };
        prev.count += 1;
        prev.scoreSum += metric.score;
        if (metric.passed) prev.passed += 1;
        stats.set(category, prev);
      }
    }
  }

  const turnCategoryAvgScores: Record<string, number> = {};
  const turnCategoryPassRates: Record<string, number> = {};
  for (const [category, row] of stats.entries()) {
    turnCategoryAvgScores[category] =
      row.count > 0 ? row.scoreSum / row.count : 0;
    turnCategoryPassRates[category] =
      row.count > 0 ? row.passed / row.count : 0;
  }
  return { turnCategoryAvgScores, turnCategoryPassRates };
}

function buildConversationMetricSummaries(results: ConversationEvalResult[]): {
  conversationMetricAvgScores: Record<string, number>;
  conversationMetricPassRates: Record<string, number>;
} {
  const stats = new Map<
    string,
    { count: number; scoreSum: number; passed: number }
  >();

  for (const result of results) {
    for (const metric of result.conversationMetrics) {
      if (metric.kind === "measurement") continue;
      const key = metric.metric;
      const prev = stats.get(key) ?? { count: 0, scoreSum: 0, passed: 0 };
      prev.count += 1;
      prev.scoreSum += metric.score;
      if (metric.passed) prev.passed += 1;
      stats.set(key, prev);
    }
  }

  const conversationMetricAvgScores: Record<string, number> = {};
  const conversationMetricPassRates: Record<string, number> = {};
  for (const [metric, row] of stats.entries()) {
    conversationMetricAvgScores[metric] =
      row.count > 0 ? row.scoreSum / row.count : 0;
    conversationMetricPassRates[metric] =
      row.count > 0 ? row.passed / row.count : 0;
  }
  return { conversationMetricAvgScores, conversationMetricPassRates };
}

export class ListConversationEvalRunSummariesUseCase {
  constructor(
    private readonly evalRepo: ConversationEvalRepository,
    private readonly datasetRepo: ConversationDatasetRepository,
  ) {}

  async execute(params?: {
    datasetId?: string;
    projectId?: string;
    limit?: number;
  }): Promise<ConversationEvalRunSummary[]> {
    const datasetIds =
      params?.projectId && !params?.datasetId
        ? (await this.datasetRepo.listDatasets(params.projectId)).map(
            (d) => d.id,
          )
        : undefined;
    const runs = await this.evalRepo.listRuns(
      params?.datasetId
        ? { datasetId: params.datasetId }
        : datasetIds !== undefined
          ? { datasetIds }
          : undefined,
    );
    const ordered = [...runs].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const limited =
      params?.limit && params.limit > 0
        ? ordered.slice(0, params.limit)
        : ordered;

    const summaries = await Promise.all(
      limited.map(
        async (run: ConversationEvalRun): Promise<ConversationEvalRunSummary> => {
          if (run.status !== "completed") {
            return {
              runId: run.id,
              datasetId: run.datasetId,
              agentVersion: run.agentVersion,
              status: run.status,
              createdAt: run.createdAt,
              completedAt: run.completedAt,
              totalConversations: 0,
              passedConversations: 0,
              failedConversations: 0,
              passRate: 0,
              avgScore: 0,
              avgTurns: 0,
              turnCategoryAvgScores: {},
              turnCategoryPassRates: {},
              conversationMetricAvgScores: {},
              conversationMetricPassRates: {},
            };
          }

          const results = await this.evalRepo.listResults(run.id);
          const totalConversations = results.length;
          const passedConversations = results.filter((r) => r.passed).length;
          const failedConversations = totalConversations - passedConversations;
          const passRate =
            totalConversations > 0 ? passedConversations / totalConversations : 0;
          const avgScore = average(results.map((r: ConversationEvalResult) => r.overallScore));
          const avgTurns = average(
            results.map((r: ConversationEvalResult) => r.turns.length),
          );
          const { turnCategoryAvgScores, turnCategoryPassRates } =
            buildTurnCategorySummaries(results);
          const { conversationMetricAvgScores, conversationMetricPassRates } =
            buildConversationMetricSummaries(results);

          return {
            runId: run.id,
            datasetId: run.datasetId,
            agentVersion: run.agentVersion,
            status: run.status,
            createdAt: run.createdAt,
            completedAt: run.completedAt,
            totalConversations,
            passedConversations,
            failedConversations,
            passRate,
            avgScore,
            avgTurns,
            turnCategoryAvgScores,
            turnCategoryPassRates,
            conversationMetricAvgScores,
            conversationMetricPassRates,
          };
        },
      ),
    );

    return summaries;
  }
}
