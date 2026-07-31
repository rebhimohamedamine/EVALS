import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DatasetId, EvaluationRunId } from "../../../domain/evaluation";
import { assertProjectAccess } from "../../persistence/project-scope";
import { errorContent, errorMessage, jsonContent } from "../content";
import { getAuthorizedRun } from "./authorize";
import type { McpToolDeps } from "./deps";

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
        "Get one evaluation run plus its summary: pass rate, overall average score, and averages/pass-rates broken down by metric category and by individual metric name.",
      inputSchema: z.object({ runId: z.string() }),
    },
    async (args) => {
      try {
        const runId = args.runId as EvaluationRunId;
        const run = await getAuthorizedRun(deps, runId);
        const summaries = await deps.useCases.listEvaluationRunSummaries.execute({
          datasetId: run.datasetId,
        });
        const summary = summaries.find((item) => item.runId === runId);
        return jsonContent({ run, summary: summary ?? null });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "compare_runs",
    {
      title: "Compare two evaluation runs",
      description:
        "Diff two evaluation runs case-by-case: avg score, success rate, token/latency/cost deltas with win rates, a natural-language conclusion, and per-case improved/regressed/unchanged status. The two runs must belong to the same dataset.",
      inputSchema: z.object({
        runIdA: z.string().describe("Baseline (\"before\") run id"),
        runIdB: z.string().describe("Candidate (\"after\") run id"),
      }),
    },
    async (args) => {
      try {
        const runIdA = args.runIdA as EvaluationRunId;
        const runIdB = args.runIdB as EvaluationRunId;
        await getAuthorizedRun(deps, runIdA);
        await getAuthorizedRun(deps, runIdB);
        const result = await deps.useCases.compareVersions.execute({ runIdA, runIdB });
        return jsonContent(result);
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
