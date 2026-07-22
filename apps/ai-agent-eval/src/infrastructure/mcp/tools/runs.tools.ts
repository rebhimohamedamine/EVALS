import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  DatasetId,
  EvaluationResult,
  EvaluationRunId,
} from "../../../domain/evaluation";
import { assertProjectAccess } from "../../persistence/project-scope";
import { errorContent, errorMessage, jsonContent } from "../content";
import { getAuthorizedRun } from "./authorize";
import type { McpToolDeps } from "./deps";

function buildRunRollup(results: EvaluationResult[]) {
  const scoresByMetric = new Map<string, number[]>();
  let failedCount = 0;

  for (const result of results) {
    if (result.metrics.some((metric) => !metric.passed)) failedCount += 1;
    for (const metric of result.metrics) {
      const scores = scoresByMetric.get(metric.metric) ?? [];
      scores.push(metric.score);
      scoresByMetric.set(metric.metric, scores);
    }
  }

  const metricAverages = Object.fromEntries(
    [...scoresByMetric.entries()].map(([metric, scores]) => [
      metric,
      scores.reduce((sum, score) => sum + score, 0) / scores.length,
    ]),
  );

  return {
    resultCount: results.length,
    passRate:
      results.length > 0 ? (results.length - failedCount) / results.length : null,
    metricAverages,
  };
}

export function registerRunTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "list_runs",
    {
      title: "List evaluation runs",
      description:
        "List evaluation runs. Provide datasetId to list runs for one dataset, or projectId to list runs across every dataset in a project.",
      inputSchema: z.object({
        datasetId: z.string().optional().describe("List runs for this dataset only"),
        projectId: z
          .string()
          .optional()
          .describe("List runs across every dataset in this project"),
      }),
    },
    async (args) => {
      try {
        if (args.datasetId) {
          const datasetId = args.datasetId as DatasetId;
          const { dataset } = await deps.useCases.getDataset.execute(datasetId);
          assertProjectAccess({ apiKey: deps.apiKey, projectId: dataset.projectId });
          const runs = await deps.useCases.listEvaluationRuns.execute(datasetId);
          return jsonContent({ runs });
        }

        if (!args.projectId) {
          return errorContent("Provide either datasetId or projectId.");
        }

        assertProjectAccess({ apiKey: deps.apiKey, projectId: args.projectId });
        const datasets = await deps.useCases.listDatasets.execute(args.projectId);
        const datasetIds = new Set(datasets.map((dataset) => dataset.id));
        const runs = (await deps.useCases.listEvaluationRuns.execute()).filter(
          (run) => datasetIds.has(run.datasetId),
        );
        return jsonContent({ runs });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_run",
    {
      title: "Get evaluation run",
      description:
        "Get one evaluation run plus a results rollup: pass rate and average score per metric.",
      inputSchema: z.object({ runId: z.string() }),
    },
    async (args) => {
      try {
        const runId = args.runId as EvaluationRunId;
        const run = await getAuthorizedRun(deps, runId);
        const results = await deps.useCases.listEvaluationResults.execute(runId);
        return jsonContent({ run, rollup: buildRunRollup(results) });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
