import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  DatasetExampleId,
  EvaluationRunId,
} from "../../../domain/evaluation";
import { errorContent, errorMessage, jsonContent } from "../content";
import { authorizeDataset, getAuthorizedRun } from "./authorize";
import type { McpToolDeps } from "./deps";

export function registerCaseTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "get_case",
    {
      title: "Get evaluation case",
      description:
        "Get one evaluation case: input, expected output, actual output, and per-metric scores.",
      inputSchema: z.object({ runId: z.string(), exampleId: z.string() }),
    },
    async (args) => {
      try {
        const runId = args.runId as EvaluationRunId;
        const exampleId = args.exampleId as DatasetExampleId;

        const run = await deps.useCases.getEvaluationRun.execute(runId);
        const { examples } = await authorizeDataset(deps, run.datasetId);
        const example = examples.find((item) => item.id === exampleId);
        if (!example) {
          return errorContent(`Example not found in run's dataset: ${exampleId}`);
        }

        const results = await deps.useCases.listEvaluationResults.execute(runId);
        const result = results.find((item) => item.exampleId === exampleId);
        if (!result) {
          return errorContent(`No result for example ${exampleId} in run ${runId}`);
        }

        return jsonContent({
          case: {
            exampleId,
            input: example.input,
            expectedOutput: example.goldenOutput,
            actualOutput: result.agentOutput,
            metrics: result.metrics,
            createdAt: result.createdAt,
          },
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "list_failed_cases",
    {
      title: "List failed cases",
      description:
        "List every case in a run where at least one metric failed, worst-first by average score across the case's metrics.",
      inputSchema: z.object({
        runId: z.string(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    },
    async (args) => {
      try {
        const runId = args.runId as EvaluationRunId;
        await getAuthorizedRun(deps, runId);
        const results = await deps.useCases.listEvaluationResults.execute(runId);

        const failed = results
          .filter((result) => result.metrics.some((metric) => !metric.passed))
          .map((result) => ({
            exampleId: result.exampleId,
            failingMetrics: result.metrics.filter((metric) => !metric.passed),
            averageScore:
              result.metrics.reduce((sum, metric) => sum + metric.score, 0) /
              Math.max(1, result.metrics.length),
          }))
          .sort((a, b) => a.averageScore - b.averageScore);

        return jsonContent({
          totalFailed: failed.length,
          cases: failed.slice(0, args.limit ?? 50),
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
