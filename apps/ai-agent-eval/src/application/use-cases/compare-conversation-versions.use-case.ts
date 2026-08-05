import type {
  ConversationDatasetId,
  ConversationEvalResult,
  ConversationEvalRunId,
  ConversationTurnResult,
} from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import {
  ConversationDatasetNotFoundError,
  ConversationEvalRunNotFoundError,
} from "../evaluation-errors";
import {
  buildPairedScoreDiffs,
  pairedComparisonStats,
  type PairedComparisonStats,
  type PairStatus,
} from "../../domain/comparison-stats";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ConversationCaseDiffStatus = "improved" | "regressed" | "unchanged";

export type ConversationCaseDiff = {
  exampleId: string;
  caseId: string | null;
  turnsA: ReadonlyArray<ConversationTurnResult>;
  turnsB: ReadonlyArray<ConversationTurnResult>;
  scoreA: number;
  scoreB: number;
  delta: number;
  status: ConversationCaseDiffStatus;
  pairStatus: PairStatus;
  conversationMetricsA: ConversationEvalResult["conversationMetrics"];
  conversationMetricsB: ConversationEvalResult["conversationMetrics"];
};

export type ConversationVersionComparisonResult = {
  dataset: { id: ConversationDatasetId; name: string };
  versionA: {
    runId: ConversationEvalRunId;
    agentVersion: string;
    completedAt: string | null;
  };
  versionB: {
    runId: ConversationEvalRunId;
    agentVersion: string;
    completedAt: string | null;
  };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  stats: PairedComparisonStats;
  cases: ConversationCaseDiff[];
};

// ─── Use case ─────────────────────────────────────────────────────────────────

export class CompareConversationVersionsUseCase {
  constructor(
    private readonly datasetRepo: ConversationDatasetRepository,
    private readonly evalRepo: ConversationEvalRepository,
  ) {}

  async execute(input: {
    datasetName: string;
    versionA: string;
    versionB: string;
  }): Promise<ConversationVersionComparisonResult> {
    const { datasetName, versionA, versionB } = input;

    const allDatasets = await this.datasetRepo.listDatasets();
    const dataset = allDatasets.find((d) => d.name === datasetName);
    if (!dataset) {
      throw new ConversationDatasetNotFoundError(
        datasetName as ConversationDatasetId,
      );
    }

    const allRuns = await this.evalRepo.listRuns({ datasetId: dataset.id });
    const runsA = allRuns
      .filter((r) => r.agentVersion === versionA)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    const runsB = allRuns
      .filter((r) => r.agentVersion === versionB)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );

    const runA = runsA[0];
    const runB = runsB[0];

    if (!runA) {
      throw new ConversationEvalRunNotFoundError(
        `${versionA} (no run found for version)` as ConversationEvalRunId,
      );
    }
    if (!runB) {
      throw new ConversationEvalRunNotFoundError(
        `${versionB} (no run found for version)` as ConversationEvalRunId,
      );
    }

    const [resultsA, resultsB, examples] = await Promise.all([
      this.evalRepo.listResults(runA.id),
      this.evalRepo.listResults(runB.id),
      this.datasetRepo.listExamples(dataset.id),
    ]);

    const mapB = new Map(resultsB.map((r) => [r.exampleId, r]));
    const exampleMap = new Map(examples.map((e) => [e.id, e]));

    const cases: ConversationCaseDiff[] = resultsA
      .map((rA) => {
        const rB = mapB.get(rA.exampleId);
        const ex = exampleMap.get(rA.exampleId);
        const scoreA = rA.overallScore;
        const scoreB = rB?.overallScore ?? 0;
        const delta = scoreB - scoreA;

        let status: ConversationCaseDiffStatus = "unchanged";
        if (delta > 0.05) status = "improved";
        else if (delta < -0.05) status = "regressed";

        return {
          exampleId: rA.exampleId,
          caseId:
            typeof ex?.metadata?.["caseId"] === "string"
              ? ex.metadata["caseId"]
              : null,
          turnsA: rA.turns,
          turnsB: rB?.turns ?? [],
          scoreA,
          scoreB,
          delta,
          status,
          pairStatus: (rB ? "paired" : "missing_b") as PairStatus,
          conversationMetricsA: rA.conversationMetrics,
          conversationMetricsB: rB?.conversationMetrics ?? [],
        };
      })
      .sort((a, b) => a.delta - b.delta);

    const scoresA = new Map(
      resultsA.map((r) => [r.exampleId as string, r.overallScore] as const),
    );
    const scoresB = new Map(
      resultsB.map((r) => [r.exampleId as string, r.overallScore] as const),
    );
    const stats = pairedComparisonStats(buildPairedScoreDiffs(scoresA, scoresB), {
      seed: 1,
    });

    const avgScoreA = avg(cases.map((c) => c.scoreA));
    const avgScoreB = avg(cases.map((c) => c.scoreB));

    return {
      dataset: { id: dataset.id, name: dataset.name },
      versionA: {
        runId: runA.id,
        agentVersion: versionA,
        completedAt: runA.completedAt?.toISOString?.() ?? null,
      },
      versionB: {
        runId: runB.id,
        agentVersion: versionB,
        completedAt: runB.completedAt?.toISOString?.() ?? null,
      },
      summary: {
        improved: cases.filter((c) => c.status === "improved").length,
        regressed: cases.filter((c) => c.status === "regressed").length,
        unchanged: cases.filter((c) => c.status === "unchanged").length,
        avgScoreA,
        avgScoreB,
        avgDelta: avgScoreB - avgScoreA,
      },
      stats,
      cases,
    };
  }
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}
