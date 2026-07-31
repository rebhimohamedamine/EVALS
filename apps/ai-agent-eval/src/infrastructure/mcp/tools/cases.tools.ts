import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { DatasetExampleId, EvaluationRunId } from "../../../domain/evaluation";
import type { TraceId } from "../../../domain/trace";
import { buildExecutionTree } from "../execution-tree";
import { computeFailedCases } from "../failed-cases";
import { errorContent, errorMessage, jsonContent } from "../content";
import { getAuthorizedRun, resolveCase } from "./authorize";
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
        const { example, result } = await resolveCase(
          deps,
          args.runId as EvaluationRunId,
          args.exampleId as DatasetExampleId,
        );
        return jsonContent({
          case: {
            exampleId: result.exampleId,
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
        return jsonContent(computeFailedCases(results, args.limit ?? 50));
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "explain_case",
    {
      title: "Explain evaluation case",
      description:
        "Get a case plus every metric's human-readable rationale, and — if its dataset example was created from a trace — that trace's execution tree, to help find why it scored the way it did.",
      inputSchema: z.object({ runId: z.string(), exampleId: z.string() }),
    },
    async (args) => {
      try {
        const { example, result } = await resolveCase(
          deps,
          args.runId as EvaluationRunId,
          args.exampleId as DatasetExampleId,
        );

        const judgeReasons = Object.fromEntries(
          result.metrics
            .filter((metric) => metric.detail)
            .map((metric) => [metric.metric, metric.detail as string]),
        );

        const sourceTraceId = example.metadata?.["traceId"];
        let executionTree: ReturnType<typeof buildExecutionTree> | null = null;
        if (typeof sourceTraceId === "string" && sourceTraceId.length > 0) {
          try {
            const trace = await deps.useCases.getTrace.execute({
              traceId: sourceTraceId as TraceId,
              apiKey: deps.apiKey,
            });
            executionTree = buildExecutionTree(trace.steps);
          } catch {
            executionTree = null;
          }
        }

        return jsonContent({
          case: {
            exampleId: result.exampleId,
            input: example.input,
            expectedOutput: example.goldenOutput,
            actualOutput: result.agentOutput,
            metrics: result.metrics,
            createdAt: result.createdAt,
          },
          judgeReasons,
          executionTree,
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
