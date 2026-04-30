import type {
  DatasetId,
  EvaluationResult,
  EvaluationRunId,
} from "../../domain/evaluation";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { EvaluationRunNotFoundError } from "../evaluation-errors";
import { DatasetNotFoundError } from "../evaluation-errors";

function toOptionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type CaseDiffStatus = "improved" | "regressed" | "unchanged";

export type CaseDiff = {
  exampleId: string;
  caseId: string | null;
  input: string | null;
  groundTruth: string | null;
  agentOutputA: string | null;
  agentOutputB: string | null;
  scoreA: number;
  scoreB: number;
  delta: number;
  status: CaseDiffStatus;
  metricsA: EvaluationResult["metrics"];
  metricsB: EvaluationResult["metrics"];
};

export type VersionComparisonResult = {
  dataset: { id: DatasetId; name: string };
  versionA: { runId: EvaluationRunId; agentVersion: string; completedAt: string | null };
  versionB: { runId: EvaluationRunId; agentVersion: string; completedAt: string | null };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  cases: CaseDiff[];
};

// ─── Use case ─────────────────────────────────────────────────────────────────

export class CompareVersionsUseCase {
  constructor(
    private readonly datasetRepo: DatasetRepository,
    private readonly evalRepo: EvaluationRepository,
  ) {}

  async execute(input: {
    datasetName: string;
    versionA: string;
    versionB: string;
  }): Promise<VersionComparisonResult> {
    const { datasetName, versionA, versionB } = input;

    // 1 — Find dataset by name
    const allDatasets = await this.datasetRepo.listDatasets();
    const dataset = allDatasets.find((d) => d.name === datasetName);
    if (!dataset) throw new DatasetNotFoundError(datasetName as DatasetId);

    // 2 — Find most-recent run for each version
    const allRuns = await this.evalRepo.listRuns(dataset.id);

    const runsA = allRuns
      .filter((r) => r.agentVersion === versionA)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const runsB = allRuns
      .filter((r) => r.agentVersion === versionB)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const runA = runsA[0];
    const runB = runsB[0];

    if (!runA) throw new EvaluationRunNotFoundError(`${versionA} (no run found for version)` as EvaluationRunId);
    if (!runB) throw new EvaluationRunNotFoundError(`${versionB} (no run found for version)` as EvaluationRunId);

    // 3 — Load results for both runs
    const [resultsA, resultsB] = await Promise.all([
      this.evalRepo.listResults(runA.id),
      this.evalRepo.listResults(runB.id),
    ]);

    // 4 — Load dataset examples for display (input / goldenOutput / caseId)
    const rawExamples = await this.datasetRepo.listExamples(dataset.id);
    const exampleMap = new Map(rawExamples.map((e) => [e.id, e]));

    // 5 — Join on exampleId and compute deltas
    const mapB = new Map(resultsB.map((r) => [r.exampleId, r]));

    const cases: CaseDiff[] = resultsA
      .map((rA) => {
        const rB = mapB.get(rA.exampleId);
        const example = exampleMap.get(rA.exampleId);
        const avgA = averageScore(rA.metrics);
        const avgB = rB ? averageScore(rB.metrics) : 0;
        const delta = avgB - avgA;

        let status: CaseDiffStatus = "unchanged";
        if (delta > 0.05) status = "improved";
        else if (delta < -0.05) status = "regressed";

        return {
          exampleId: rA.exampleId,
          caseId: toOptionalString(example?.metadata?.["caseId"]),
          input: example?.input ?? null,
          groundTruth: example?.goldenOutput ?? null,
          agentOutputA: rA.agentOutput ?? null,
          agentOutputB: rB?.agentOutput ?? null,
          scoreA: avgA,
          scoreB: avgB,
          delta,
          status,
          metricsA: rA.metrics,
          metricsB: rB?.metrics ?? [],
        };
      })
      .sort((a, b) => a.delta - b.delta); // regressions first

    const avgScoreA = avg(cases.map((c) => c.scoreA));
    const avgScoreB = avg(cases.map((c) => c.scoreB));

    return {
      dataset: { id: dataset.id, name: dataset.name },
      versionA: { runId: runA.id, agentVersion: versionA, completedAt: runA.completedAt?.toISOString?.() ?? null },
      versionB: { runId: runB.id, agentVersion: versionB, completedAt: runB.completedAt?.toISOString?.() ?? null },
      summary: {
        improved: cases.filter((c) => c.status === "improved").length,
        regressed: cases.filter((c) => c.status === "regressed").length,
        unchanged: cases.filter((c) => c.status === "unchanged").length,
        avgScoreA,
        avgScoreB,
        avgDelta: avgScoreB - avgScoreA,
      },
      cases,
    };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function averageScore(metrics: EvaluationResult["metrics"]): number {
  if (!metrics || metrics.length === 0) return 0;
  return metrics.reduce((sum, m) => sum + m.score, 0) / metrics.length;
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}
