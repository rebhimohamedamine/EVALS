import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import process from "node:process";
import type { AuthVariables } from "./auth.middleware";
import {
  listAccessibleProjectIdsForRequest,
  requireOptionalProjectAccess,
  requireProjectAccess,
} from "./project-auth";
import {
  createPromptOptimizationReportSchema,
  gepaConfigSchema,
  miprov2ConfigSchema,
  promptOptimizationAlgorithmSchema,
  promptOptimizationLegacyMetricSchema,
  promptOptimizationMetricParamsSchema,
  promptOptimizationMetricsConfigSchema,
  promptOptimizationRunConfigSchema,
  promptOptimizationTargetSchema,
} from "../../domain/prompt-optimization";
import type { PromptOptimizationStore } from "../../application/prompt-optimization-store";
import type { GetDatasetUseCase } from "../../application/use-cases/get-dataset.use-case";
import type { LLMJudgeIntegrationStore } from "../persistence/llm-judge-integration.store";
import type { PushPromptUseCase } from "../../application/use-cases/push-prompt.use-case";
import { executePromptOptimizationStudioRun } from "../../application/prompt-optimization-service";
import type { AgentExecutorPort } from "../../domain/ports/agent-executor.port";
import type { CaseMetricScorer } from "../../application/case-metric-scorer";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";

const chatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().min(1).max(20_000),
});

const runPromptOptimizationSchema = z
  .object({
    projectId: z.string().min(1),
    datasetId: z.string().min(1),
    promptTemplate: z.string().max(20_000).optional(),
    messages: z.array(chatMessageSchema).min(1).max(20).optional(),
    algorithm: promptOptimizationAlgorithmSchema.default("GEPA"),
    label: z.string().max(200).optional(),
    /** @deprecated Prefer gepa.iterations / miprov2.numTrials. */
    iterations: z.number().int().min(1).max(50).optional(),
    maxExamples: z.number().int().min(1).max(50).optional(),
    /** @deprecated Prefer metrics + metricPacks. */
    metric: promptOptimizationLegacyMetricSchema.default("equals"),
    metricParams: promptOptimizationMetricParamsSchema,
    metrics: promptOptimizationMetricsConfigSchema.optional(),
    metricPacks: z.array(z.string().min(1)).max(50).optional(),
    target: promptOptimizationTargetSchema.optional(),
    gepa: gepaConfigSchema.partial().optional(),
    miprov2: miprov2ConfigSchema.partial().optional(),
    runConfig: promptOptimizationRunConfigSchema.partial().optional(),
    /** @deprecated Phase 3 always runs SDK; `legacy` is remapped with a warning. */
    engine: z.enum(["legacy", "sdk"]).optional(),
    integrationId: z.string().min(1).optional(),
    saveToPromptStudio: z.boolean().optional().default(true),
    promptId: z.string().min(1).max(120).optional(),
    /**
     * Enqueue a pg-boss job instead of running inline.
     * Also accepted via `?async=1` or `PROMPT_OPT_ASYNC=1`.
     * Incompatible with `?stream=1`.
     */
    async: z.boolean().optional(),
  })
  .refine(
    (body) =>
      Boolean(body.promptTemplate?.trim()) ||
      Boolean(body.messages && body.messages.length > 0),
    { message: "Provide promptTemplate or messages." },
  );

type RunBody = z.infer<typeof runPromptOptimizationSchema>;

function wantsAsync(body: RunBody, queryAsync: string | undefined): boolean {
  if (queryAsync === "1" || queryAsync === "true") return true;
  if (body.async === true) return true;
  return process.env.PROMPT_OPT_ASYNC === "1";
}

export function createPromptOptimizationRoutes(deps: {
  store: PromptOptimizationStore;
  getDataset: GetDatasetUseCase;
  llmJudgeIntegrationStore: LLMJudgeIntegrationStore;
  pushPrompt?: PushPromptUseCase;
  agentExecutor?: AgentExecutorPort;
  caseMetricScorer?: CaseMetricScorer;
}) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.post(
    "/",
    zValidator("json", createPromptOptimizationReportSchema),
    async (c) => {
      const body = c.req.valid("json");
      await requireProjectAccess(c, body.projectId ?? "default");
      const report = await deps.store.create(body);
      return c.json({ report }, 201);
    },
  );

  app.post(
    "/run",
    zValidator("json", runPromptOptimizationSchema),
    async (c) => {
      const body = c.req.valid("json");
      await requireProjectAccess(c, body.projectId);

      const stream = c.req.query("stream") === "1";
      const asyncMode = wantsAsync(body, c.req.query("async"));

      if (stream && asyncMode) {
        return c.json({ error: "stream=1 and async cannot be combined." }, 400);
      }

      if (asyncMode) {
        try {
          const jobId = await enqueueJob({
            name: JOB_NAMES.PROMPT_OPTIMIZATION_RUN,
            payload: {
              projectId: body.projectId,
              datasetId: body.datasetId,
              promptTemplate: body.promptTemplate,
              messages: body.messages,
              algorithm: body.algorithm,
              label: body.label,
              iterations: body.iterations,
              maxExamples: body.maxExamples,
              metric: body.metric,
              metricParams: body.metricParams,
              metrics: body.metrics,
              metricPacks: body.metricPacks,
              target: body.target,
              gepa: body.gepa,
              miprov2: body.miprov2,
              runConfig: body.runConfig,
              engine: body.engine,
              integrationId: body.integrationId,
              saveToPromptStudio: body.saveToPromptStudio,
              promptId: body.promptId,
            },
          });
          return c.json({ jobId, status: "queued" }, 202);
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : "Failed to enqueue prompt optimization.";
          return c.json({ error: message }, 500);
        }
      }

      if (stream) {
        const encoder = new TextEncoder();
        const readable = new ReadableStream({
          start(controller) {
            let closed = false;
            const heartbeat = setInterval(() => {
              emit({ type: "heartbeat", at: new Date().toISOString() });
            }, 5_000);

            const closeStream = () => {
              if (closed) return;
              closed = true;
              clearInterval(heartbeat);
              try {
                controller.close();
              } catch {
                // client gone
              }
            };

            const emit = (event: Record<string, unknown>) => {
              if (closed) return;
              try {
                controller.enqueue(
                  encoder.encode(`${JSON.stringify(event)}\n`),
                );
              } catch {
                closed = true;
                clearInterval(heartbeat);
              }
            };

            void (async () => {
              try {
                const result = await executePromptOptimizationStudioRun(
                  deps,
                  body,
                  (event) => {
                    emit(event as unknown as Record<string, unknown>);
                  },
                );
                emit({
                  type: "result",
                  report: result.report,
                  promptStudio: result.promptStudio,
                });
              } catch (error) {
                emit({
                  type: "error",
                  error:
                    error instanceof Error
                      ? error.message
                      : "Prompt optimization failed.",
                });
              } finally {
                closeStream();
              }
            })();
          },
        });

        return new Response(readable, {
          status: 200,
          headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
          },
        });
      }

      try {
        const result = await executePromptOptimizationStudioRun(deps, body);
        return c.json(result, 201);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Prompt optimization failed.";
        const status =
          message.includes("LLM judge") || message.includes("EVAL_AGENT_URL")
            ? 400
            : 500;
        return c.json({ error: message }, status);
      }
    },
  );

  app.get("/", async (c) => {
    const projectId = c.req.query("projectId");
    await requireOptionalProjectAccess(c, projectId);
    const accessibleProjectIds = projectId
      ? undefined
      : await listAccessibleProjectIdsForRequest(c);
    const reports = await deps.store.list(projectId, accessibleProjectIds);
    return c.json({ reports });
  });

  app.get("/:id", async (c) => {
    const report = await deps.store.get(c.req.param("id"));
    if (!report)
      return c.json({ error: "Prompt optimization report not found" }, 404);
    await requireProjectAccess(c, report.projectId);
    return c.json({ report });
  });

  return app;
}
