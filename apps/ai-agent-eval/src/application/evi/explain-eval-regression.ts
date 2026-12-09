import type {
  EviConfidence,
  EviDiagnosis,
  EviEvidenceItem,
} from "../../domain/evi";
import type {
  CaseDiff,
  VersionComparisonResult,
} from "../use-cases/compare-versions.use-case";

export type EvalRegressionExplanation = {
  diagnosis: EviDiagnosis;
  message: string;
  topRegressions: CaseDiff[];
};

function confidenceFromComparison(
  comparison: VersionComparisonResult,
): EviConfidence {
  if (!comparison.diagnostics.valid) return "possible";
  if (comparison.stats.significant && comparison.stats.direction === "regressed") {
    return "confirmed";
  }
  if (comparison.summary.regressed > 0) return "strong";
  if (comparison.summary.improved > 0) return "strong";
  return "possible";
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function score(value: number): string {
  return value.toFixed(3);
}

export function explainEvalRegression(
  comparison: VersionComparisonResult,
): EvalRegressionExplanation {
  const { summary, stats, diagnostics, versionA, versionB, operational } =
    comparison;
  const topRegressions = comparison.cases
    .filter((item) => item.status === "regressed")
    .slice(0, 8);
  const topImprovements = comparison.cases
    .filter((item) => item.status === "improved")
    .slice(0, 5);

  const whatHappened = [
    `Compared run \`${versionA.runId}\` (${versionA.agentVersion}) → \`${versionB.runId}\` (${versionB.agentVersion}) on dataset **${comparison.dataset.name}**.`,
    `Success rate ${pct(summary.successRateA)} → ${pct(summary.successRateB)}; avg score ${score(summary.avgScoreA)} → ${score(summary.avgScoreB)} (Δ ${summary.avgDelta >= 0 ? "+" : ""}${score(summary.avgDelta)}).`,
    `Cases: **${summary.improved}** improved · **${summary.regressed}** regressed · **${summary.unchanged}** unchanged.`,
  ].join(" ");

  const significance =
    stats.nPaired === 0
      ? "No paired cases available for a statistical test."
      : stats.significant
        ? `Paired bootstrap test is **significant** (${stats.direction}); mean Δ ${stats.meanDelta?.toFixed(3) ?? "n/a"}.`
        : `Paired bootstrap test is **not significant** (${stats.direction}); treat case-level swings cautiously.`;

  const metricLines = diagnostics.metrics
    .filter((metric) => metric.delta !== null && Math.abs(metric.delta) >= 0.02)
    .slice(0, 5)
    .map((metric) => {
      const delta = metric.delta ?? 0;
      return `- \`${metric.metric}\`: ${(metric.before ?? 0).toFixed(3)} → ${(metric.after ?? 0).toFixed(3)} (Δ ${delta >= 0 ? "+" : ""}${delta.toFixed(3)})`;
    });

  const likelyCause =
    summary.regressed === 0 && summary.improved === 0
      ? "No material case-level score changes between these runs."
      : summary.regressed > summary.improved
        ? [
            diagnostics.conclusion,
            significance,
            topRegressions[0]
              ? `Largest drop on case \`${topRegressions[0].caseId ?? topRegressions[0].exampleId}\` (Δ ${topRegressions[0].delta.toFixed(3)}).`
              : null,
          ]
            .filter(Boolean)
            .join(" ")
        : [
            diagnostics.conclusion,
            significance,
            topImprovements[0]
              ? `Largest gain on case \`${topImprovements[0].caseId ?? topImprovements[0].exampleId}\`.`
              : null,
          ]
            .filter(Boolean)
            .join(" ");

  const evidence: EviEvidenceItem[] = [
    {
      id: "cmp-summary",
      kind: "comparison",
      ref: { type: "eval_run", id: versionB.runId },
      summary: `A→B success ${pct(summary.successRateA)}→${pct(summary.successRateB)}; ${summary.regressed} regressions`,
      confidence: confidenceFromComparison(comparison),
    },
    ...topRegressions.slice(0, 5).map((item, index) => ({
      id: `reg-${index + 1}`,
      kind: "eval_result" as const,
      ref: {
        type: "eval_result" as const,
        id: item.exampleId,
        run_id: versionB.runId,
      },
      summary: `Regressed ${item.caseId ?? item.exampleId}: ${score(item.scoreA)} → ${score(item.scoreB)} (Δ ${item.delta.toFixed(3)})`,
      confidence: "strong" as const,
    })),
  ];

  const unknowns: string[] = [];
  if (!diagnostics.valid) {
    unknowns.push(...diagnostics.reasons);
  }
  if (stats.nMissingA + stats.nMissingB > 0) {
    unknowns.push(
      `${stats.nMissingA + stats.nMissingB} unpaired cases were excluded from the significance test.`,
    );
  }

  const recommended = [
    summary.regressed > 0
      ? "Open the top regressed cases and inspect agent outputs vs ground truth."
      : "No regressions — spot-check a few improved cases to confirm the gain is real.",
    "Ask Evi about a specific regressed example id for a deeper walkthrough.",
    operational.delta.avgLatencyMs !== null &&
    Math.abs(operational.delta.avgLatencyMs) > 50
      ? `Check latency shift (${operational.delta.avgLatencyMs >= 0 ? "+" : ""}${operational.delta.avgLatencyMs.toFixed(0)}ms avg).`
      : null,
  ].filter((item): item is string => Boolean(item));

  const diagnosis: EviDiagnosis = {
    what_happened: whatHappened,
    likely_cause: likelyCause,
    confidence: confidenceFromComparison(comparison),
    failure_mode:
      summary.regressed > 0 ? "eval.regression" : "eval.stable_or_improved",
    evidence,
    unknowns,
    recommended_next_steps: recommended,
  };

  const message = [
    "**Eval regression analysis**",
    "",
    whatHappened,
    "",
    `**Verdict:** ${likelyCause}`,
    "",
    metricLines.length > 0 ? ["**Metric deltas:**", ...metricLines, ""].join("\n") : null,
    topRegressions.length > 0
      ? [
          "**Top regressions:**",
          ...topRegressions.slice(0, 5).map(
            (item) =>
              `- \`${item.caseId ?? item.exampleId}\`: ${score(item.scoreA)} → ${score(item.scoreB)} (Δ ${item.delta.toFixed(3)})`,
          ),
          "",
        ].join("\n")
      : null,
    "**Next:**",
    ...recommended.map((step) => `- ${step}`),
  ]
    .filter(Boolean)
    .join("\n");

  return { diagnosis, message, topRegressions };
}

export function formatEvalRunBrief(input: {
  runId: string;
  agentVersion: string;
  status: string;
  datasetId?: string;
  metricNames?: string[];
  completedAt?: string | null;
}): string {
  return [
    `**Eval run** \`${input.runId}\``,
    `- Agent version: ${input.agentVersion}`,
    `- Status: ${input.status}`,
    input.datasetId ? `- Dataset: \`${input.datasetId}\`` : null,
    input.metricNames?.length
      ? `- Metrics: ${input.metricNames.join(", ")}`
      : null,
    input.completedAt ? `- Completed: ${input.completedAt}` : null,
    "",
    "Ask me to compare this run to another (`runIdA` / `runIdB`) to explain regressions.",
  ]
    .filter(Boolean)
    .join("\n");
}
