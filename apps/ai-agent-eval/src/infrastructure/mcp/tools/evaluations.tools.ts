import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  DatasetId,
  EvaluationMetricsConfig,
  EvaluationRunId,
} from "../../../domain/evaluation";
import { DatasetQualityGateError } from "../../../application/evaluation-errors";
import { JOB_NAMES } from "../../queue/queue.types";
import { enqueueJob } from "../../queue/queue.client";
import { errorContent, errorMessage, jsonContent } from "../content";
import { logMcpWriteAction } from "../audit-log";
import { authorizeDataset, getAuthorizedRun } from "./authorize";
import type { McpToolDeps } from "./deps";

const metricsConfigSchema = z
  .object({
    sql: z.array(z.string()).optional(),
    chart: z.array(z.string()).optional(),
    tool: z.array(z.string()).optional(),
    overall: z.array(z.string()).optional(),
    span: z.array(z.string()).optional(),
    trace: z.array(z.string()).optional(),
    session: z.array(z.string()).optional(),
  })
  .optional();

/** Mirrors execute-evaluation-inline.use-case.ts's InlineOutput and evaluation.controller.ts's executeInlineSchema exactly. */
const expectedToolSchema = z.union([
  z.string(),
  z.object({
    name: z.string().min(1),
    arguments: z.unknown().optional(),
    required: z.boolean().optional(),
  }),
]);

const evalSpanEvidenceSchema = z.object({
  spanId: z.string().optional(),
  parentSpanId: z.string().optional(),
  name: z.string().min(1),
  component: z.enum(["llm", "code", "system"]),
  input: z.string().optional(),
  output: z.string().optional(),
  expectedOutput: z.string().optional(),
  toolName: z.string().optional(),
  toolArguments: z.unknown().optional(),
  expectedToolName: z.string().optional(),
  expectedToolArguments: z.unknown().optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
  runtimeMs: z.number().nonnegative().optional(),
  retryCount: z.number().nonnegative().optional(),
  error: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const evalTraceEvidenceSchema = z.object({
  traceId: z.string().optional(),
  spans: z.array(evalSpanEvidenceSchema).optional(),
  totalLatencyMs: z.number().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  finalOutput: z.string().optional(),
  expectedOutput: z.string().optional(),
  failureMode: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const evalSessionEvidenceSchema = z.object({
  sessionId: z.string().optional(),
  traces: z.array(evalTraceEvidenceSchema).optional(),
  turnCount: z.number().nonnegative().optional(),
  totalCostUsd: z.number().nonnegative().optional(),
  userCorrections: z.number().nonnegative().optional(),
  completed: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const caseOutputSchema = z.object({
  exampleId: z.string().min(1),
  generatedOutput: z.string().optional(),
  agentOutput: z.string().optional().describe("Alias for generatedOutput"),
  actualTools: z.array(expectedToolSchema).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  durationMs: z.number().nonnegative().optional(),
  tokenUsage: z
    .object({
      inputTokens: z.number().nonnegative(),
      outputTokens: z.number().nonnegative(),
      totalTokens: z.number().nonnegative(),
      costInCredits: z.number().nonnegative().optional(),
    })
    .optional(),
  costUsd: z.number().nonnegative().optional(),
  sqlExecutionTimeMs: z.number().nonnegative().optional(),
  customMetrics: z
    .array(
      z.object({
        name: z.string().min(1),
        score: z.number().min(0).max(1),
        passed: z.boolean(),
        detail: z.string().optional(),
      }),
    )
    .optional(),
  trace: evalTraceEvidenceSchema.optional(),
  session: evalSessionEvidenceSchema.optional(),
});

/** Mirrors evaluation.controller.ts's private isCallableAgentUrl/canRerunEvaluationRun — not exported there. */
function isCallableAgentUrl(agentUrl: string): boolean {
  try {
    const parsed = new URL(agentUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function canRerunEvaluationRun(run: { agentUrl: string; sourceCommand?: unknown }): boolean {
  return Boolean(run.sourceCommand) || isCallableAgentUrl(run.agentUrl);
}

export function registerEvaluationTools(server: McpServer, deps: McpToolDeps): void {
  server.registerTool(
    "run_evaluation",
    {
      title: "Run evaluation",
      description:
        "Start a new evaluation run against an existing dataset and execute it. Execution is asynchronous (queued) — poll get_run/list_runs afterward for status. Called without confirm, returns a preview (dataset case count) instead of starting anything.",
      inputSchema: z.object({
        datasetId: z.string(),
        agentVersion: z.string(),
        agentUrl: z.string().describe("Callable HTTP(S) endpoint of the agent under test"),
        metrics: metricsConfigSchema.describe(
          "Metric names bucketed by category (sql/chart/tool/overall/span/trace/session) — see list_metrics for valid names",
        ),
        confirm: z.boolean().optional(),
      }),
    },
    async (args) => {
      try {
        const datasetId = args.datasetId as DatasetId;
        const { examples } = await authorizeDataset(deps, datasetId);

        if (!args.confirm) {
          await logMcpWriteAction(deps, "run_evaluation", "preview", { datasetId });
          return jsonContent({
            preview: {
              datasetId,
              exampleCount: examples.length,
              agentVersion: args.agentVersion,
              agentUrl: args.agentUrl,
              metrics: args.metrics ?? {},
            },
          });
        }

        const run = await deps.useCases.startEvaluationRun.execute({
          datasetId,
          agentVersion: args.agentVersion,
          agentUrl: args.agentUrl,
          metrics: (args.metrics ?? {}) as Partial<EvaluationMetricsConfig>,
        });
        const jobId = await enqueueJob({
          name: JOB_NAMES.EVAL_RUN_EXECUTE,
          payload: { runId: run.id },
        });

        await logMcpWriteAction(deps, "run_evaluation", "executed", {
          datasetId,
          runId: run.id,
          jobId,
        });
        return jsonContent({ run, jobId, status: "queued" });
      } catch (error) {
        await logMcpWriteAction(deps, "run_evaluation", "error", {
          datasetId: args.datasetId,
          error: errorMessage(error),
        });
        if (error instanceof DatasetQualityGateError) {
          return jsonContent({ error: error.message, report: error.report });
        }
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "rerun",
    {
      title: "Rerun an evaluation run",
      description:
        "Clone a prior run's dataset/agentUrl/metrics config (optionally overriding agentVersion/agentUrl) into a new run and execute it. Called without confirm, returns a preview instead of starting anything.",
      inputSchema: z.object({
        runId: z.string(),
        agentVersion: z.string().optional().describe("Override the prior run's agentVersion"),
        agentUrl: z.string().optional().describe("Override the prior run's agentUrl"),
        confirm: z.boolean().optional(),
      }),
    },
    async (args) => {
      try {
        const priorRunId = args.runId as EvaluationRunId;
        const priorRun = await getAuthorizedRun(deps, priorRunId);
        const { examples } = await authorizeDataset(deps, priorRun.datasetId);

        const agentVersion = args.agentVersion ?? priorRun.agentVersion;
        const agentUrl = args.agentUrl ?? priorRun.agentUrl;

        if (!args.confirm) {
          await logMcpWriteAction(deps, "rerun", "preview", { priorRunId });
          return jsonContent({
            preview: {
              datasetId: priorRun.datasetId,
              exampleCount: examples.length,
              agentVersion,
              agentUrl,
              metrics: priorRun.metrics,
            },
          });
        }

        const run = await deps.useCases.startEvaluationRun.execute({
          datasetId: priorRun.datasetId,
          agentVersion,
          agentUrl,
          metrics: priorRun.metrics,
        });
        const jobId = await enqueueJob({
          name: JOB_NAMES.EVAL_RUN_EXECUTE,
          payload: { runId: run.id },
        });

        await logMcpWriteAction(deps, "rerun", "executed", {
          priorRunId,
          runId: run.id,
          jobId,
        });
        return jsonContent({ run, jobId, status: "queued" });
      } catch (error) {
        await logMcpWriteAction(deps, "rerun", "error", {
          priorRunId: args.runId,
          error: errorMessage(error),
        });
        if (error instanceof DatasetQualityGateError) {
          return jsonContent({ error: error.message, report: error.report });
        }
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "rerun_failed_cases",
    {
      title: "Rerun failed cases",
      description:
        "Re-execute failing cases in a prior run, in place (same run — not a new one). By default reruns every currently-failing case; pass exampleIds to target only specific ones, e.g. to leave genuine content failures untouched while retrying one that failed for an unrelated (judge/LLM/infra) reason. Called without confirm, returns a preview instead of starting anything.",
      inputSchema: z.object({
        runId: z.string(),
        exampleIds: z
          .array(z.string())
          .optional()
          .describe(
            "Only rerun these specific failing example ids; defaults to every failing case in the run",
          ),
        confirm: z.boolean().optional(),
      }),
    },
    async (args) => {
      const runId = args.runId as EvaluationRunId;
      try {
        const run = await getAuthorizedRun(deps, runId);
        const results = await deps.useCases.listEvaluationResults.execute(runId);
        const allFailedExampleIds = results
          .filter((result) => result.metrics.some((metric) => !metric.passed))
          .map((result) => result.exampleId as string);

        if (allFailedExampleIds.length === 0) {
          return jsonContent({ message: "No failed cases in this run — nothing to rerun." });
        }

        const targetExampleIds = args.exampleIds
          ? allFailedExampleIds.filter((id) => args.exampleIds!.includes(id))
          : allFailedExampleIds;

        if (args.exampleIds && targetExampleIds.length === 0) {
          return errorContent(
            `None of the requested example ids are currently failing in this run. Currently failing: ${allFailedExampleIds.join(", ")}`,
          );
        }

        if (!args.confirm) {
          await logMcpWriteAction(deps, "rerun_failed_cases", "preview", { runId });
          return jsonContent({
            preview: {
              runId,
              totalFailedCount: allFailedExampleIds.length,
              targetCount: targetExampleIds.length,
              exampleIds: targetExampleIds,
            },
          });
        }

        if (!canRerunEvaluationRun(run)) {
          return errorContent(
            "This run can't be rerun — it has no stored command to replay and no callable agentUrl. " +
              "If you've regenerated output for a specific case yourself, use submit_case_results to resubmit it directly instead.",
          );
        }

        const jobId = run.sourceCommand
          ? await enqueueJob({
              name: JOB_NAMES.EVAL_RUN_RERUN_CASES,
              payload: { runId, exampleIds: targetExampleIds },
            })
          : await enqueueJob({
              name: JOB_NAMES.EVAL_RUN_EXECUTE,
              payload: { runId, exampleIds: targetExampleIds },
            });

        await logMcpWriteAction(deps, "rerun_failed_cases", "executed", {
          runId,
          jobId,
          exampleCount: targetExampleIds.length,
        });
        return jsonContent({ jobId, status: "queued", runId, exampleIds: targetExampleIds });
      } catch (error) {
        await logMcpWriteAction(deps, "rerun_failed_cases", "error", {
          runId,
          error: errorMessage(error),
        });
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "submit_case_results",
    {
      title: "Submit case results",
      description:
        "Resubmit corrected/regenerated output for one or more specific cases in a run, rescoring just those without touching the run's other results. Use this when a run can't be replayed through run_evaluation/rerun/rerun_failed_cases (e.g. inline-imported runs with no callable agentUrl or stored command) — regenerate the output yourself (however that run's content is actually produced), then hand it back here. Called without confirm, previews the targeted cases' current scores instead of overwriting anything.",
      inputSchema: z.object({
        runId: z.string(),
        outputs: z.array(caseOutputSchema).min(1),
        confirm: z.boolean().optional(),
      }),
    },
    async (args) => {
      const runId = args.runId as EvaluationRunId;
      try {
        await getAuthorizedRun(deps, runId);
        const existingResults = await deps.useCases.listEvaluationResults.execute(runId);
        const existingByExample = new Map(
          existingResults.map((result) => [result.exampleId as string, result]),
        );

        if (!args.confirm) {
          await logMcpWriteAction(deps, "submit_case_results", "preview", {
            runId,
            exampleCount: args.outputs.length,
          });
          return jsonContent({
            preview: {
              runId,
              targets: args.outputs.map((output) => {
                const existing = existingByExample.get(output.exampleId);
                return {
                  exampleId: output.exampleId,
                  currentlyPassed: existing
                    ? existing.metrics.every((metric) => metric.passed)
                    : null,
                  currentMetrics: existing?.metrics ?? null,
                };
              }),
            },
          });
        }

        const result = await deps.useCases.executeEvaluationInline.execute({
          runId,
          outputs: args.outputs.map((output) => ({
            exampleId: output.exampleId,
            generatedOutput: output.generatedOutput ?? output.agentOutput ?? "",
            metadata: output.metadata,
            durationMs: output.durationMs,
            tokenUsage: output.tokenUsage,
            costUsd: output.costUsd,
            sqlExecutionTimeMs: output.sqlExecutionTimeMs,
            actualTools: output.actualTools,
            customMetrics: output.customMetrics,
            trace: output.trace,
            session: output.session,
          })),
        });

        await logMcpWriteAction(deps, "submit_case_results", "executed", {
          runId,
          exampleCount: args.outputs.length,
        });
        return jsonContent(result);
      } catch (error) {
        await logMcpWriteAction(deps, "submit_case_results", "error", {
          runId,
          error: errorMessage(error),
        });
        return errorContent(errorMessage(error));
      }
    },
  );
}
