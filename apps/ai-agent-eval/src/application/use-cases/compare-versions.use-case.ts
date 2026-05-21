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
  versionA: { runId: EvaluationRunId; agentVersion: string; completedAt: string | null };
  versionB: { runId: EvaluationRunId; agentVersion: string; completedAt: string | null };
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
    const mapA = new Map(resultsA.map((r) => [r.exampleId, r]));

    const cases: CaseDiff[] = resultsA
      .map((rA) => {
        const rB = mapB.get(rA.exampleId);
        const example = exampleMap.get(rA.exampleId);
        const avgA = averageScore(rA.metrics);
        const avgB = rB ? averageScore(rB.metrics) : 0;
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

    const avgScoreA = avg(cases.map((c) => c.scoreA));
    const avgScoreB = avg(cases.map((c) => c.scoreB));
    const operationalA = summarizeOperational(resultsA);
    const operationalB = summarizeOperational(resultsB);
    const diagnostics = buildDiagnostics({
      examples: rawExamples.length,
      resultsA,
      resultsB,
      mapA,
      mapB,
      cases,
      operationalA,
      operationalB,
    });

    return {
      dataset: { id: dataset.id, name: dataset.name },
      versionA: { runId: runA.id, agentVersion: versionA, completedAt: runA.completedAt?.toISOString?.() ?? null },
      versionB: { runId: runB.id, agentVersion: versionB, completedAt: runB.completedAt?.toISOString?.() ?? null },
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
      diagnostics,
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

function summarizeOperational(results: EvaluationResult[]): OperationalSummary {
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
    failedCases: results.filter((result) => averageScore(result.metrics) < 0.8).length,
    successRate: successRate(results.map((result) => averageScore(result.metrics))),
    avgScore: avg(results.map((result) => averageScore(result.metrics))),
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
}): ComparisonDiagnostics {
  const reasons: string[] = [];
  const paired = input.cases.filter((item) => input.mapB.has(item.exampleId)).length;
  const missingBefore = Math.max(0, input.examples - input.resultsA.length);
  const missingAfter = Math.max(0, input.examples - paired);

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
    ? conclusionText(totalTokens, avgScore)
    : `Comparison invalid. ${reasons[0] ?? "The variants did not complete equivalent work."}`;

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
