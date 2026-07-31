import type { FailedCaseSummary } from "./failed-cases";
import type {
  McpReport,
  RegressionMetricDelta,
  RegressionReport,
  RunSummaryReport,
} from "./report-types";

function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function formatValue(value: number | null): string {
  return value === null ? "—" : value.toFixed(3);
}

function renderWorstCases(cases: FailedCaseSummary[]): string {
  if (cases.length === 0) return "_No failing cases._";
  const rows = cases.map(
    (item) =>
      `| ${item.exampleId} | ${formatValue(item.averageScore)} | ${item.failingMetrics.map((metric) => metric.metric).join(", ")} |`,
  );
  return [
    "| Example | Avg score | Failing metrics |",
    "| --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function renderRunSummary(report: RunSummaryReport): string {
  const categories = Object.keys(report.categoryAvgScores);
  const categoryRows =
    categories.length > 0
      ? [
          "| Category | Avg score | Pass rate |",
          "| --- | --- | --- |",
          ...categories.map(
            (category) =>
              `| ${category} | ${formatValue(report.categoryAvgScores[category] ?? null)} | ${formatPct(report.categoryPassRates[category] ?? 0)} |`,
          ),
        ].join("\n")
      : "_No metrics recorded._";

  return [
    `# Evaluation run summary — ${report.run.id}`,
    "",
    `- **Dataset:** ${report.run.datasetId}`,
    `- **Agent version:** ${report.run.agentVersion}`,
    `- **Status:** ${report.run.status}`,
    `- **Cases:** ${report.totalCases}`,
    `- **Pass rate:** ${formatPct(report.passRate)}`,
    `- **Average score:** ${formatValue(report.avgScore)}`,
    "",
    "## By metric category",
    "",
    categoryRows,
    "",
    "## Worst cases",
    "",
    renderWorstCases(report.worstCases),
  ].join("\n");
}

function renderDeltaTable(title: string, deltas: RegressionMetricDelta[]): string {
  if (deltas.length === 0) return `**${title}:** none`;
  const rows = deltas.map(
    (delta) =>
      `| ${delta.metric} | ${formatValue(delta.before)} | ${formatValue(delta.after)} | ${delta.percent === null ? "—" : `${delta.percent}%`} |`,
  );
  return [
    `**${title}**`,
    "",
    "| Metric | Before | After | Change |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function renderRegression(report: RegressionReport): string {
  const lines = [
    `# Regression report — ${report.fromRunId} → ${report.toRunId}`,
    "",
    `_Threshold: ±${report.thresholdPct}%_`,
    "",
    report.conclusion,
    "",
    renderDeltaTable("Regressions", report.regressions),
    "",
    renderDeltaTable("Improvements", report.improvements),
  ];

  if (report.sampleRegressedCases.length > 0) {
    lines.push(
      "",
      "## Sample regressed cases",
      "",
      "| Example | Before | After | Delta |",
      "| --- | --- | --- | --- |",
      ...report.sampleRegressedCases.map(
        (item) =>
          `| ${item.exampleId} | ${item.scoreBefore.toFixed(3)} | ${item.scoreAfter.toFixed(3)} | ${item.delta.toFixed(3)} |`,
      ),
    );
  }

  return lines.join("\n");
}

function asJsonCodeBlock(value: unknown): string {
  return ["```json", JSON.stringify(value, null, 2), "```"].join("\n");
}

/** Renders a generate_report/generate_regression_report result. Anything without a recognized `kind` falls back to a JSON code block. */
export function renderReportMarkdown(report: unknown): string {
  if (!report || typeof report !== "object" || !("kind" in report)) {
    return asJsonCodeBlock(report);
  }

  const typed = report as McpReport;
  if (typed.kind === "run_summary") return renderRunSummary(typed);
  if (typed.kind === "regression") return renderRegression(typed);
  return asJsonCodeBlock(report);
}
