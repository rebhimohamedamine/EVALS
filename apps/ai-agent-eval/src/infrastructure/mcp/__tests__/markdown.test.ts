import { describe, expect, it } from "vitest";
import { renderReportMarkdown } from "../markdown";
import type { RegressionReport, RunSummaryReport } from "../report-types";

describe("renderReportMarkdown", () => {
  it("renders a run_summary report with category table and worst cases", () => {
    const report: RunSummaryReport = {
      kind: "run_summary",
      run: {
        id: "run-1",
        datasetId: "dataset-1",
        agentVersion: "v1",
        status: "completed",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        completedAt: new Date("2026-01-01T00:05:00.000Z"),
      },
      totalCases: 10,
      passRate: 0.8,
      avgScore: 0.75,
      categoryAvgScores: { sql: 0.9 },
      categoryPassRates: { sql: 0.8 },
      overallMetricAvgScores: {},
      overallMetricPassRates: {},
      worstCases: [
        {
          exampleId: "ex-1",
          averageScore: 0.1,
          failingMetrics: [
            { metric: "sql_exact_match", category: "sql", score: 0.1, passed: false },
          ],
        },
      ],
    };

    const markdown = renderReportMarkdown(report);

    expect(markdown).toContain("# Evaluation run summary — run-1");
    expect(markdown).toContain("**Pass rate:** 80.0%");
    expect(markdown).toContain("| sql | 0.900 | 80.0% |");
    expect(markdown).toContain("| ex-1 | 0.100 | sql_exact_match |");
  });

  it("renders a regression report with separate regression/improvement tables", () => {
    const report: RegressionReport = {
      kind: "regression",
      fromRunId: "run-a",
      toRunId: "run-b",
      thresholdPct: 5,
      conclusion: "After reduced total_tokens by 12%.",
      regressions: [
        { metric: "avg_score", before: 0.9, after: 0.8, delta: -0.1, percent: -11.1 },
      ],
      improvements: [
        { metric: "total_tokens", before: 1000, after: 800, delta: -200, percent: -20 },
      ],
      sampleRegressedCases: [
        { exampleId: "ex-1", scoreBefore: 0.9, scoreAfter: 0.5, delta: -0.4 },
      ],
    };

    const markdown = renderReportMarkdown(report);

    expect(markdown).toContain("# Regression report — run-a → run-b");
    expect(markdown).toContain("**Regressions**");
    expect(markdown).toContain("| avg_score | 0.900 | 0.800 | -11.1% |");
    expect(markdown).toContain("**Improvements**");
    expect(markdown).toContain("| total_tokens | 1000.000 | 800.000 | -20% |");
    expect(markdown).toContain("## Sample regressed cases");
  });

  it("falls back to a JSON code block for anything without a known kind", () => {
    const markdown = renderReportMarkdown({ foo: "bar" });
    expect(markdown).toBe('```json\n{\n  "foo": "bar"\n}\n```');
  });
});
