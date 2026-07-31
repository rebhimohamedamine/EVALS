import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { EvaluationRunId } from "../../../domain/evaluation";
import { computeFailedCases } from "../failed-cases";
import { renderReportMarkdown } from "../markdown";
import type {
  RegressionMetricDelta,
  RegressionReport,
  RunSummaryReport,
} from "../report-types";
import { errorContent, errorMessage, jsonContent } from "../content";
import { getAuthorizedRun } from "./authorize";
import type { McpToolDeps } from "./deps";

/** Direction for each of CompareVersionsUseCase's 7 fixed aggregate metrics — true if a higher value is better. */
const HIGHER_IS_BETTER: Record<string, boolean> = {
  avg_score: true,
  success_rate: true,
  prompt_tokens: false,
  completion_tokens: false,
  total_tokens: false,
  latency_ms: false,
  cost_usd: false,
};

export function registerReportTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "generate_report",
    {
      title: "Generate run summary report",
      description:
        "Build a summary report for one run: pass rate, average score, breakdowns by metric category and individual metric name, and worst-scoring cases. Pass the returned report to export_markdown for a shareable write-up.",
      inputSchema: z.object({
        runId: z.string(),
        worstCaseLimit: z.number().int().min(1).max(50).optional(),
      }),
    },
    async (args) => {
      try {
        const runId = args.runId as EvaluationRunId;
        const run = await getAuthorizedRun(deps, runId);
        const summaries = await deps.useCases.listEvaluationRunSummaries.execute({
          datasetId: run.datasetId,
        });
        const summary = summaries.find((item) => item.runId === runId);
        if (!summary) {
          return errorContent(`No results found for run ${runId}.`);
        }

        const results = await deps.useCases.listEvaluationResults.execute(runId);
        const { cases: worstCases } = computeFailedCases(
          results,
          args.worstCaseLimit ?? 10,
        );

        const report: RunSummaryReport = {
          kind: "run_summary",
          run: {
            id: run.id,
            datasetId: run.datasetId,
            agentVersion: run.agentVersion,
            status: run.status,
            createdAt: run.createdAt,
            completedAt: run.completedAt,
          },
          totalCases: summary.totalCases,
          passRate: summary.passRate,
          avgScore: summary.avgScore,
          categoryAvgScores: summary.categoryAvgScores,
          categoryPassRates: summary.categoryPassRates,
          overallMetricAvgScores: summary.overallMetricAvgScores,
          overallMetricPassRates: summary.overallMetricPassRates,
          worstCases,
        };

        return jsonContent({ report });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "generate_regression_report",
    {
      title: "Generate regression report",
      description:
        "Compare a baseline and candidate run (same dataset) and flag every aggregate metric (avg_score, success_rate, tokens, latency, cost) whose change exceeds thresholdPct, with sample regressed cases. Built on the same comparison as compare_runs.",
      inputSchema: z.object({
        fromRunId: z.string().describe("Baseline run id"),
        toRunId: z.string().describe("Candidate run id"),
        thresholdPct: z
          .number()
          .min(0)
          .optional()
          .describe("Minimum absolute percent change to flag (default 5)"),
      }),
    },
    async (args) => {
      try {
        const fromRunId = args.fromRunId as EvaluationRunId;
        const toRunId = args.toRunId as EvaluationRunId;
        await getAuthorizedRun(deps, fromRunId);
        await getAuthorizedRun(deps, toRunId);

        const comparison = await deps.useCases.compareVersions.execute({
          runIdA: fromRunId,
          runIdB: toRunId,
        });

        const thresholdPct = args.thresholdPct ?? 5;
        const regressions: RegressionMetricDelta[] = [];
        const improvements: RegressionMetricDelta[] = [];

        for (const delta of comparison.diagnostics.metrics) {
          if (delta.delta === null || delta.percent === null) continue;
          if (Math.abs(delta.percent) < thresholdPct) continue;

          const higherIsBetter = HIGHER_IS_BETTER[delta.metric] ?? true;
          const isImprovement = higherIsBetter ? delta.delta > 0 : delta.delta < 0;
          const entry: RegressionMetricDelta = {
            metric: delta.metric,
            before: delta.before,
            after: delta.after,
            delta: delta.delta,
            percent: delta.percent,
          };
          (isImprovement ? improvements : regressions).push(entry);
        }

        const report: RegressionReport = {
          kind: "regression",
          fromRunId,
          toRunId,
          thresholdPct,
          conclusion: comparison.diagnostics.conclusion,
          regressions,
          improvements,
          sampleRegressedCases: comparison.cases
            .filter((item) => item.status === "regressed")
            .slice(0, 5)
            .map((item) => ({
              exampleId: item.exampleId,
              scoreBefore: item.scoreA,
              scoreAfter: item.scoreB,
              delta: item.delta,
            })),
        };

        return jsonContent({ report });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "export_markdown",
    {
      title: "Export report as Markdown",
      description:
        "Render a generate_report or generate_regression_report result (the `report` object, the one with a `kind` field) as a Markdown document.",
      inputSchema: z.object({
        report: z.record(z.string(), z.unknown()),
      }),
    },
    async (args) => {
      return jsonContent({ markdown: renderReportMarkdown(args.report) });
    },
  );
}
