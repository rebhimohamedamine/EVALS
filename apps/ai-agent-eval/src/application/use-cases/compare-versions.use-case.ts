import {
  averageQualityScore,
  type DatasetId,
  type EvaluationResult,
  type EvaluationRun,
  type EvaluationRunId,
} from "../../domain/evaluation";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { EvaluationRunNotFoundError } from "../evaluation-errors";
import { DatasetNotFoundError } from "../evaluation-errors";
import { computeRunCompleteness, type RunCompleteness } from "../../domain/run-completeness";
import {
  buildPairedScoreDiffs,
  pairedComparisonStats,
  type PairedComparisonStats,
  type PairStatus,
} from "../../domain/comparison-stats";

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
  pairStatus: PairStatus;
  operational: {
    latencyMsA: number | null;
    latencyMsB: number | null;
    promptTokensA: number;
    promptTokensB: number;
    completionTokensA: number;
    completionTokensB: number;
    totalTokensA: number;
    totalTokensB: number;
    costUsdA: number;
    costUsdB: number;
  };
  metricsA: EvaluationResult["metrics"];
  metricsB: EvaluationResult["metrics"];
};

export type VersionComparisonResult = {
  dataset: { id: DatasetId; name: string };
  versionA: {
    runId: EvaluationRunId;
    agentVersion: string;
    completedAt: string | null;
    isComplete: boolean;
    completedCases: number;
    totalCases: number;
  };
  versionB: {
    runId: EvaluationRunId;
    agentVersion: string;
    completedAt: string | null;
    isComplete: boolean;
    completedCases: number;
    totalCases: number;
  };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    successRateA: number;
    successRateB: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  operational: {
    variantA: OperationalSummary;
    variantB: OperationalSummary;
    delta: OperationalDelta;
  };
  // Paired statistics over the union of example ids (missing cases counted, not
  // zero-filled). A regression is only flagged when the bootstrap CI excludes 0.
  stats: PairedComparisonStats;
  diagnostics: ComparisonDiagnostics;
  cases: CaseDiff[];
};

export type OperationalSummary = {
  totalCases: number;
  failedCases: number;
  successRate: number;
  avgScore: number;
  avgLatencyMs: number | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  examplesWithOperationalData: number;
};

export type OperationalDelta = {
  avgLatencyMs: number | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  totalTokensPct: number | null;
  totalCostPct: number | null;
};

export type MetricDelta = {
  metric: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  percent: number | null;
  winRate: number | null;
};

export type ComparisonDiagnostics = {
  valid: boolean;
  reasons: string[];
  caseCounts: {
    dataset: number;
    beforeResults: number;
    afterResults: number;
    paired: number;
    missingBefore: number;
    missingAfter: number;
  };
  metrics: MetricDelta[];
  conclusion: string;
};

// ─── Use case ─────────────────────────────────────────────────────────────────

export class CompareVersionsUseCase {
  constructor(
    private readonly datasetRepo: DatasetRepository,
    private readonly evalRepo: EvaluationRepository,
  ) {}

  async execute(
    input:
      | { datasetName: string; versionA: string; versionB: string; metric?: string }
      | { runIdA: EvaluationRunId; runIdB: EvaluationRunId; metric?: string },
  ): Promise<VersionComparisonResult> {
    // When `metric` is set (e.g. "execution_accuracy"), every case is scored on
    // that single metric instead of the average of all quality metrics.
    const scoreOf = (metrics: EvaluationResult["metrics"]): number =>
      input.metric ? metricScore(metrics, input.metric) : averageScore(metrics);
    const resolved =
      "runIdA" in input
        ? await this.resolveByRunIds(input.runIdA, input.runIdB)
        : await this.resolveByAgentVersion(input.datasetName, input.versionA, input.versionB);

    const {
      dataset,
      rawExamples,
      exampleMap,
      runA,
      resultsA,
      completenessA,
      labelA: versionA,
      runB,
      resultsB,
      completenessB,
      labelB: versionB,
    } = resolved;

    // 5 — Join on exampleId and compute deltas
    const mapB = new Map(resultsB.map((r) => [r.exampleId, r]));
    const mapA = new Map(resultsA.map((r) => [r.exampleId, r]));

    const cases: CaseDiff[] = resultsA
      .map((rA) => {
        const rB = mapB.get(rA.exampleId);
        const example = exampleMap.get(rA.exampleId);
        const avgA = scoreOf(rA.metrics);
        const avgB = rB ? scoreOf(rB.metrics) : 0;
        const delta = avgB - avgA;
        const opA = operationalOf(rA);
        const opB = rB ? operationalOf(rB) : emptyCaseOperational();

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
          pairStatus: (rB ? "paired" : "missing_b") as PairStatus,
          operational: {
            latencyMsA: opA.latencyMs,
            latencyMsB: opB.latencyMs,
            promptTokensA: opA.promptTokens,
            promptTokensB: opB.promptTokens,
            completionTokensA: opA.completionTokens,
            completionTokensB: opB.completionTokens,
            totalTokensA: opA.totalTokens,
            totalTokensB: opB.totalTokens,
            costUsdA: opA.costUsd,
            costUsdB: opB.costUsd,
          },
          metricsA: rA.metrics,
          metricsB: rB?.metrics ?? [],
        };
      })
      .sort((a, b) => a.delta - b.delta); // regressions first

    const scoresA = new Map(
      resultsA.map((r) => [r.exampleId, scoreOf(r.metrics)] as const),
    );
    const scoresB = new Map(
      resultsB.map((r) => [r.exampleId, scoreOf(r.metrics)] as const),
    );
    const stats = pairedComparisonStats(buildPairedScoreDiffs(scoresA, scoresB), {
      seed: 1,
    });

    const avgScoreA = avg(cases.map((c) => c.scoreA));
    const avgScoreB = avg(cases.map((c) => c.scoreB));
    const operationalA = summarizeOperational(resultsA, scoreOf);
    const operationalB = summarizeOperational(resultsB, scoreOf);
    const diagnostics = buildDiagnostics({
      examples: rawExamples.length,
      resultsA,
      resultsB,
      mapA,
      mapB,
      cases,
      operationalA,
      operationalB,
      versionA,
      versionB,
      completenessA,
      completenessB,
      stats,
    });

    return {
      dataset: { id: dataset.id, name: dataset.name },
      versionA: {
        runId: runA.id,
        agentVersion: versionA,
        completedAt: runA.completedAt?.toISOString?.() ?? null,
        isComplete: completenessA.isComplete,
        completedCases: completenessA.completedCases,
        totalCases: completenessA.totalCases,
      },
      versionB: {
        runId: runB.id,
        agentVersion: versionB,
        completedAt: runB.completedAt?.toISOString?.() ?? null,
        isComplete: completenessB.isComplete,
        completedCases: completenessB.completedCases,
        totalCases: completenessB.totalCases,
      },
      summary: {
        improved: cases.filter((c) => c.status === "improved").length,
        regressed: cases.filter((c) => c.status === "regressed").length,
        unchanged: cases.filter((c) => c.status === "unchanged").length,
        successRateA: successRate(cases.map((c) => c.scoreA)),
        successRateB: successRate(cases.map((c) => c.scoreB)),
        avgScoreA,
        avgScoreB,
        avgDelta: avgScoreB - avgScoreA,
      },
      operational: {
        variantA: operationalA,
        variantB: operationalB,
        delta: operationalDelta(operationalA, operationalB),
      },
      stats,
      diagnostics,
      cases,
    };
  }

  /** Original lookup path: most-recent *complete* run per agentVersion string.
   *  Only distinguishes two runs when the dataset actually has ≥2 distinct
   *  agentVersion values — most benchmark datasets in practice have exactly
   *  one (every run comes from the same static connector), so this path
   *  alone can't compare two specific re-runs of the same agent. See
   *  resolveByRunIds for that case. */
  private async resolveByAgentVersion(datasetName: string, versionA: string, versionB: string) {
    const allDatasets = await this.datasetRepo.listDatasets();
    const dataset = allDatasets.find((d) => d.name === datasetName);
    if (!dataset) throw new DatasetNotFoundError(datasetName as DatasetId);

    // Load dataset examples first: needed both for display and to pick the
    // most-recent *complete* run per version, not just most-recent (a killed
    // run never leaves "running" status, so completeness has to be measured
    // against actual case coverage, not status — see run-completeness.ts).
    const rawExamples = await this.datasetRepo.listExamples(dataset.id);
    const exampleMap = new Map(rawExamples.map((e) => [e.id, e]));
    const datasetExampleIds = rawExamples.map((e) => e.id);

    const allRuns = await this.evalRepo.listRuns({ datasetId: dataset.id });
    const byCreatedAtDesc = (a: EvaluationRun, b: EvaluationRun) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    const runsA = allRuns.filter((r) => r.agentVersion === versionA).sort(byCreatedAtDesc);
    const runsB = allRuns.filter((r) => r.agentVersion === versionB).sort(byCreatedAtDesc);

    const [bestA, bestB] = await Promise.all([
      findMostRecentCompleteRun(this.evalRepo, runsA, datasetExampleIds),
      findMostRecentCompleteRun(this.evalRepo, runsB, datasetExampleIds),
    ]);
    if (!bestA) throw new EvaluationRunNotFoundError(`${versionA} (no run found for version)` as EvaluationRunId);
    if (!bestB) throw new EvaluationRunNotFoundError(`${versionB} (no run found for version)` as EvaluationRunId);

    return {
      dataset,
      rawExamples,
      exampleMap,
      runA: bestA.run,
      resultsA: bestA.results,
      completenessA: bestA.completeness,
      labelA: versionA,
      runB: bestB.run,
      resultsB: bestB.results,
      completenessB: bestB.completeness,
      labelB: versionB,
    };
  }

  /** Compares two specific runs directly by id, regardless of agentVersion —
   *  the path that actually works for repeated re-runs of the same static
   *  connector (see resolveByAgentVersion's note). Labels each side with its
   *  run id since agentVersion alone won't distinguish them in that case. */
  private async resolveByRunIds(runIdA: EvaluationRunId, runIdB: EvaluationRunId) {
    const [runA, runB] = await Promise.all([
      this.evalRepo.findRunById(runIdA),
      this.evalRepo.findRunById(runIdB),
    ]);
    if (!runA) throw new EvaluationRunNotFoundError(runIdA);
    if (!runB) throw new EvaluationRunNotFoundError(runIdB);
    if (runA.datasetId !== runB.datasetId) {
      throw new Error("Cannot compare runs from different datasets.");
    }

    const dataset = await this.datasetRepo.findDatasetById(runA.datasetId);
    if (!dataset) throw new DatasetNotFoundError(runA.datasetId);

    const rawExamples = await this.datasetRepo.listExamples(dataset.id);
    const exampleMap = new Map(rawExamples.map((e) => [e.id, e]));
    const datasetExampleIds = rawExamples.map((e) => e.id);

    const [resultsA, resultsB] = await Promise.all([
      this.evalRepo.listResults(runA.id, { includeRawArtifacts: false }),
      this.evalRepo.listResults(runB.id, { includeRawArtifacts: false }),
    ]);
    const completenessA = computeRunCompleteness(datasetExampleIds, resultsA.map((r) => r.exampleId));
    const completenessB = computeRunCompleteness(datasetExampleIds, resultsB.map((r) => r.exampleId));

    const label = (run: EvaluationRun) => `${run.agentVersion} · run ${run.id.slice(0, 8)}`;
    return {
      dataset,
      rawExamples,
      exampleMap,
      runA,
      resultsA,
      completenessA,
      labelA: label(runA),
      runB,
      resultsB,
      completenessB,
      labelB: label(runB),
    };
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Picks the most-recent run (of the pre-sorted, most-recent-first candidates)
 * that actually covers the whole dataset, fetching results one run at a time
 * and stopping at the first hit — falls back to the single most-recent run's
 * (already-fetched) results if none of the candidates are complete, rather
 * than silently comparing against nothing when a version has never finished.
 */
async function findMostRecentCompleteRun(
  evalRepo: EvaluationRepository,
  candidates: EvaluationRun[],
  datasetExampleIds: string[],
): Promise<{ run: EvaluationRun; results: EvaluationResult[]; completeness: RunCompleteness } | null> {
  let fallback: { run: EvaluationRun; results: EvaluationResult[]; completeness: RunCompleteness } | null =
    null;
  for (const run of candidates) {
    // Only reads metadata.durationMs/tokenUsage/costUsd (see operationalOf),
    // never metadata.artifacts.*/connectorResponse — safe to drop those.
    const results = await evalRepo.listResults(run.id, {
      includeRawArtifacts: false,
    });
    const completeness = computeRunCompleteness(
      datasetExampleIds,
      results.map((result) => result.exampleId),
    );
    if (completeness.isComplete) return { run, results, completeness };
    if (!fallback) fallback = { run, results, completeness };
  }
  return fallback;
}

function averageScore(metrics: EvaluationResult["metrics"]): number {
  return averageQualityScore(metrics);
}

function metricScore(
  metrics: EvaluationResult["metrics"],
  metric: string,
): number {
  return metrics.find((item) => String(item.metric) === metric)?.score ?? 0;
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((s, n) => s + n, 0) / nums.length;
}

function metadataOf(result: EvaluationResult): Record<string, unknown> {
  return result.metadata && typeof result.metadata === "object"
    ? result.metadata
    : {};
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function tokenUsageOf(result: EvaluationResult): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costInCredits?: number;
} | null {
  const tokenUsage = metadataOf(result)["tokenUsage"];
  if (!tokenUsage || typeof tokenUsage !== "object" || Array.isArray(tokenUsage)) {
    return null;
  }
  const record = tokenUsage as Record<string, unknown>;
  const inputTokens = optionalNumber(record["inputTokens"]) ?? 0;
  const outputTokens = optionalNumber(record["outputTokens"]) ?? 0;
  const totalTokens =
    optionalNumber(record["totalTokens"]) ?? inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(optionalNumber(record["costInCredits"]) !== null
      ? { costInCredits: optionalNumber(record["costInCredits"])! }
      : {}),
  };
}

function emptyCaseOperational() {
  return {
    latencyMs: null,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
}

function operationalOf(result: EvaluationResult) {
  const metadata = metadataOf(result);
  const usage = tokenUsageOf(result);
  return {
    latencyMs: optionalNumber(metadata["durationMs"]),
    promptTokens: usage?.inputTokens ?? 0,
    completionTokens: usage?.outputTokens ?? 0,
    totalTokens: usage?.totalTokens ?? 0,
    costUsd:
      optionalNumber(metadata["costUsd"]) ?? usage?.costInCredits ?? 0,
  };
}

function summarizeOperational(
  results: EvaluationResult[],
  scoreOf: (metrics: EvaluationResult["metrics"]) => number = averageScore,
): OperationalSummary {
  let latencyCount = 0;
  let latencyTotal = 0;
  let examplesWithOperationalData = 0;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;

  for (const result of results) {
    const metadata = metadataOf(result);
    const latency = optionalNumber(metadata["durationMs"]);
    const usage = tokenUsageOf(result);
    const costUsd =
      optionalNumber(metadata["costUsd"]) ?? usage?.costInCredits ?? 0;

    if (latency !== null) {
      latencyCount++;
      latencyTotal += latency;
    }
    if (usage) {
      totalPromptTokens += usage.inputTokens;
      totalCompletionTokens += usage.outputTokens;
      totalTokens += usage.totalTokens;
    }
    totalCostUsd += costUsd;
    if (latency !== null || usage || costUsd > 0) {
      examplesWithOperationalData++;
    }
  }

  return {
    totalCases: results.length,
    failedCases: results.filter((result) => scoreOf(result.metrics) < 0.8).length,
    successRate: successRate(results.map((result) => scoreOf(result.metrics))),
    avgScore: avg(results.map((result) => scoreOf(result.metrics))),
    avgLatencyMs:
      latencyCount > 0 ? Math.round(latencyTotal / latencyCount) : null,
    totalPromptTokens,
    totalCompletionTokens,
    totalTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    examplesWithOperationalData,
  };
}

function pctDelta(base: number, candidate: number): number | null {
  if (base === 0) return null;
  return Number((((candidate - base) / base) * 100).toFixed(2));
}

function operationalDelta(
  a: OperationalSummary,
  b: OperationalSummary,
): OperationalDelta {
  return {
    avgLatencyMs:
      a.avgLatencyMs !== null && b.avgLatencyMs !== null
        ? b.avgLatencyMs - a.avgLatencyMs
        : null,
    totalPromptTokens: b.totalPromptTokens - a.totalPromptTokens,
    totalCompletionTokens: b.totalCompletionTokens - a.totalCompletionTokens,
    totalTokens: b.totalTokens - a.totalTokens,
    totalCostUsd: Number((b.totalCostUsd - a.totalCostUsd).toFixed(6)),
    totalTokensPct: pctDelta(a.totalTokens, b.totalTokens),
    totalCostPct: pctDelta(a.totalCostUsd, b.totalCostUsd),
  };
}

function successRate(scores: number[]): number {
  if (scores.length === 0) return 0;
  return scores.filter((score) => score >= 0.8).length / scores.length;
}

function metricDelta(
  metric: string,
  before: number | null,
  after: number | null,
  winRate: number | null,
): MetricDelta {
  const delta = before !== null && after !== null ? after - before : null;
  return {
    metric,
    before,
    after,
    delta,
    percent:
      before !== null && after !== null ? pctDelta(before, after) : null,
    winRate,
  };
}

function winRate(values: Array<{ before: number; after: number }>, lowerIsBetter = false): number | null {
  if (values.length === 0) return null;
  const wins = values.filter(({ before, after }) =>
    lowerIsBetter ? after < before : after > before,
  ).length;
  return wins / values.length;
}

function buildDiagnostics(input: {
  examples: number;
  resultsA: EvaluationResult[];
  resultsB: EvaluationResult[];
  mapA: Map<string, EvaluationResult>;
  mapB: Map<string, EvaluationResult>;
  cases: CaseDiff[];
  operationalA: OperationalSummary;
  operationalB: OperationalSummary;
  versionA: string;
  versionB: string;
  completenessA: RunCompleteness;
  completenessB: RunCompleteness;
  stats: PairedComparisonStats;
}): ComparisonDiagnostics {
  const reasons: string[] = [];
  const paired = input.cases.filter((item) => input.mapB.has(item.exampleId)).length;
  const missingBefore = Math.max(0, input.examples - input.resultsA.length);
  const missingAfter = Math.max(0, input.examples - paired);

  if (!input.completenessA.isComplete) {
    reasons.push(
      `No fully completed run exists for "${input.versionA}" — using its most recent run anyway (${input.completenessA.completedCases}/${input.completenessA.totalCases} cases).`,
    );
  }
  if (!input.completenessB.isComplete) {
    reasons.push(
      `No fully completed run exists for "${input.versionB}" — using its most recent run anyway (${input.completenessB.completedCases}/${input.completenessB.totalCases} cases).`,
    );
  }
  if (input.resultsA.length !== input.resultsB.length) {
    reasons.push(
      `Variant result counts differ: before=${input.resultsA.length}, after=${input.resultsB.length}.`,
    );
  }
  if (paired !== input.examples) {
    reasons.push(
      `Only ${paired}/${input.examples} dataset cases have paired before/after results.`,
    );
  }
  if (input.operationalA.examplesWithOperationalData < input.resultsA.length) {
    reasons.push("Before variant is missing token/latency data for at least one case.");
  }
  if (input.operationalB.examplesWithOperationalData < input.resultsB.length) {
    reasons.push("After variant is missing token/latency data for at least one case.");
  }
  if (input.operationalA.totalTokens === 0 || input.operationalB.totalTokens === 0) {
    reasons.push("Token totals are zero for at least one variant.");
  }

  const tokenPairs = input.cases
    .filter((item) => input.mapB.has(item.exampleId))
    .map((item) => ({
      before: item.operational.totalTokensA,
      after: item.operational.totalTokensB,
    }))
    .filter((item) => item.before > 0 && item.after > 0);
  const latencyPairs = input.cases
    .filter((item) => item.operational.latencyMsA !== null && item.operational.latencyMsB !== null)
    .map((item) => ({
      before: item.operational.latencyMsA!,
      after: item.operational.latencyMsB!,
    }));

  const metrics = [
    metricDelta(
      "avg_score",
      avg(input.cases.map((item) => item.scoreA)),
      avg(input.cases.map((item) => item.scoreB)),
      winRate(input.cases.map((item) => ({ before: item.scoreA, after: item.scoreB }))),
    ),
    metricDelta(
      "success_rate",
      successRate(input.cases.map((item) => item.scoreA)),
      successRate(input.cases.map((item) => item.scoreB)),
      winRate(input.cases.map((item) => ({
        before: item.scoreA >= 0.8 ? 1 : 0,
        after: item.scoreB >= 0.8 ? 1 : 0,
      }))),
    ),
    metricDelta(
      "prompt_tokens",
      input.operationalA.totalPromptTokens,
      input.operationalB.totalPromptTokens,
      winRate(
        input.cases.map((item) => ({
          before: item.operational.promptTokensA,
          after: item.operational.promptTokensB,
        })).filter((item) => item.before > 0 && item.after > 0),
        true,
      ),
    ),
    metricDelta(
      "completion_tokens",
      input.operationalA.totalCompletionTokens,
      input.operationalB.totalCompletionTokens,
      winRate(
        input.cases.map((item) => ({
          before: item.operational.completionTokensA,
          after: item.operational.completionTokensB,
        })).filter((item) => item.before > 0 && item.after > 0),
        true,
      ),
    ),
    metricDelta(
      "total_tokens",
      input.operationalA.totalTokens,
      input.operationalB.totalTokens,
      winRate(tokenPairs, true),
    ),
    metricDelta(
      "latency_ms",
      input.operationalA.avgLatencyMs,
      input.operationalB.avgLatencyMs,
      winRate(latencyPairs, true),
    ),
    metricDelta(
      "cost_usd",
      input.operationalA.totalCostUsd,
      input.operationalB.totalCostUsd,
      winRate(
        input.cases.map((item) => ({
          before: item.operational.costUsdA,
          after: item.operational.costUsdB,
        })).filter((item) => item.before > 0 && item.after > 0),
        true,
      ),
    ),
  ];

  const valid = reasons.length === 0;
  const totalTokens = metrics.find((item) => item.metric === "total_tokens");
  const avgScore = metrics.find((item) => item.metric === "avg_score");
  const conclusion = valid
    ? `${conclusionText(totalTokens, avgScore)} ${significanceText(input.stats)}`
    : `Comparison invalid. ${reasons[0] ?? "The variants did not complete equivalent work."} ${significanceText(input.stats)}`;

  return {
    valid,
    reasons,
    caseCounts: {
      dataset: input.examples,
      beforeResults: input.resultsA.length,
      afterResults: input.resultsB.length,
      paired,
      missingBefore,
      missingAfter,
    },
    metrics,
    conclusion,
  };
}

function significanceText(stats: PairedComparisonStats): string {
  if (stats.nPaired === 0 || stats.bootstrapCI === null) {
    return "No paired cases to test for significance.";
  }
  const ci = stats.bootstrapCI;
  const ciText = `95% CI [${ci.lo.toFixed(3)}, ${ci.hi.toFixed(3)}]`;
  if (!stats.significant) {
    return `Score delta is not statistically significant (${ciText} includes 0).`;
  }
  return stats.direction === "improved"
    ? `Significant improvement in paired scores (${ciText}).`
    : `Significant regression in paired scores (${ciText}).`;
}

function conclusionText(
  totalTokens: MetricDelta | undefined,
  avgScore: MetricDelta | undefined,
): string {
  if (!totalTokens || totalTokens.delta === null) {
    return "Comparison completed, but token delta is unavailable.";
  }
  const tokenPhrase =
    totalTokens.delta < 0
      ? `After reduced total_tokens by ${Math.abs(totalTokens.percent ?? 0)}%.`
      : totalTokens.delta > 0
        ? `After increased total_tokens by ${Math.abs(totalTokens.percent ?? 0)}%.`
        : "After had no total_tokens change.";
  const scoreDelta = avgScore?.delta ?? 0;
  const scorePhrase =
    Math.abs(scoreDelta) < 0.01
      ? "Average score stayed effectively flat."
      : scoreDelta > 0
        ? `Average score improved by ${scoreDelta.toFixed(3)}.`
        : `Average score dropped by ${Math.abs(scoreDelta).toFixed(3)}.`;
  return `${tokenPhrase} ${scorePhrase}`;
}
