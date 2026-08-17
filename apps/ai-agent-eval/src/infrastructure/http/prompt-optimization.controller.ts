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
import { createPromptOptimizationReportSchema } from "../../domain/prompt-optimization";
import type { PromptOptimizationStore } from "../../application/prompt-optimization-store";
import type { GetDatasetUseCase } from "../../application/use-cases/get-dataset.use-case";
import type { LLMJudgeIntegrationStore } from "../persistence/llm-judge-integration.store";
import type { PushPromptUseCase } from "../../application/use-cases/push-prompt.use-case";
import {
  runPromptOptimization,
  type PromptOptimizationProgressEvent,
} from "../../application/prompt-optimization-runner";
import type { DatasetId } from "../../domain/evaluation";
import type { StoredPromptOptimizationReport } from "../../domain/prompt-optimization";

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
    algorithm: z.enum(["GEPA", "MIPROv2"]).default("GEPA"),
    label: z.string().max(200).optional(),
    iterations: z.number().int().min(1).max(12).optional(),
    maxExamples: z.number().int().min(1).max(50).optional(),
    metric: z.enum(["equals", "json_schema", "geval", "levenshtein"]).default("equals"),
    metricParams: z
      .object({
        caseSensitive: z.boolean().optional(),
        jsonSchema: z.string().max(20_000).optional(),
        taskIntroduction: z.string().max(10_000).optional(),
        evaluationCriteria: z.string().max(10_000).optional(),
        referenceKey: z.string().max(120).optional(),
      })
      .optional(),
    integrationId: z.string().min(1).optional(),
    saveToPromptStudio: z.boolean().optional().default(true),
    promptId: z.string().min(1).max(120).optional(),
  })
  .refine(
    (body) =>
      Boolean(body.promptTemplate?.trim()) ||
      Boolean(body.messages && body.messages.length > 0),
    { message: "Provide promptTemplate or messages." },
  );

type RunBody = z.infer<typeof runPromptOptimizationSchema>;

export function createPromptOptimizationRoutes(deps: {
  store: PromptOptimizationStore;
  getDataset: GetDatasetUseCase;
  llmJudgeIntegrationStore: LLMJudgeIntegrationStore;
  pushPrompt?: PushPromptUseCase;
}) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.post("/", zValidator("json", createPromptOptimizationReportSchema), async (c) => {
    const body = c.req.valid("json");
    await requireProjectAccess(c, body.projectId ?? "default");
    const report = await deps.store.create(body);
    return c.json({ report }, 201);
  });

  app.post("/run", zValidator("json", runPromptOptimizationSchema), async (c) => {
    const body = c.req.valid("json");
    await requireProjectAccess(c, body.projectId);

    const stream = c.req.query("stream") === "1";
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
              controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
            } catch {
              closed = true;
              clearInterval(heartbeat);
            }
          };

          void (async () => {
            try {
              const result = await executeOptimizationRun(deps, body, (event) => {
                emit(event as unknown as Record<string, unknown>);
              });
              emit({
                type: "result",
                report: result.report,
                promptStudio: result.promptStudio,
              });
            } catch (error) {
              emit({
                type: "error",
                error: error instanceof Error ? error.message : "Prompt optimization failed.",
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
      const result = await executeOptimizationRun(deps, body);
      return c.json(result, 201);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Prompt optimization failed.";
      const status = message.includes("LLM judge") || message.includes("EVAL_AGENT_URL") ? 400 : 500;
      return c.json({ error: message }, status);
    }
  });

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
    if (!report) return c.json({ error: "Prompt optimization report not found" }, 404);
    await requireProjectAccess(c, report.projectId);
    return c.json({ report });
  });

  return app;
}

async function executeOptimizationRun(
  deps: {
    store: PromptOptimizationStore;
    getDataset: GetDatasetUseCase;
    llmJudgeIntegrationStore: LLMJudgeIntegrationStore;
    pushPrompt?: PushPromptUseCase;
  },
  body: RunBody,
  onProgress?: (event: PromptOptimizationProgressEvent | { type: "log"; level: "info"; message: string }) => void,
): Promise<{
  report: StoredPromptOptimizationReport;
  promptStudio: { promptId: string; version: number } | null;
}> {
  const { dataset, examples } = await deps.getDataset.execute(body.datasetId as DatasetId);
  if (dataset.projectId && dataset.projectId !== body.projectId) {
    throw new Error("Dataset does not belong to this project.");
  }

  let llm = null as Awaited<ReturnType<typeof resolveLlm>> | null;
  try {
    llm = await resolveLlm(deps.llmJudgeIntegrationStore, body.projectId, body.integrationId);
  } catch {
    llm = null;
  }

  const useEvalAgent = Boolean(process.env.EVAL_AGENT_URL?.trim());
  if (!llm && !useEvalAgent) {
    throw new Error(
      "Configure an LLM judge integration for this project (Integrations) or set EVAL_AGENT_URL to run Prompt Studio.",
    );
  }

  onProgress?.({
    type: "log",
    level: "info",
    message: `Loaded dataset "${dataset.name}" with ${examples.length} examples`,
  });

  const created = await runPromptOptimization({
    projectId: body.projectId,
    label: body.label,
    algorithm: body.algorithm,
    promptTemplate: body.promptTemplate,
    messages: body.messages,
    examples,
    iterations: body.iterations,
    maxExamples: body.maxExamples,
    metric: body.metric,
    metricParams: body.metricParams,
    llm,
    useEvalAgent: !llm && useEvalAgent,
    onProgress,
  });

  const report = await deps.store.create(created);

  let promptStudio: { promptId: string; version: number } | null = null;
  if (body.saveToPromptStudio && deps.pushPrompt) {
    const bestPrompt = created.prompts[created.bestId] as
      | { textTemplate?: string; messagesTemplate?: Array<{ role: string; content: string }> }
      | undefined;
    const template =
      typeof bestPrompt?.textTemplate === "string"
        ? bestPrompt.textTemplate
        : bestPrompt?.messagesTemplate
          ? bestPrompt.messagesTemplate
              .map((message) => `${message.role}: ${message.content}`)
              .join("\n\n")
          : body.promptTemplate ??
            body.messages?.map((message) => `${message.role}: ${message.content}`).join("\n\n") ??
            "";
    const promptId = body.promptId?.trim() || `studio-${body.projectId}`;
    const pushed = await deps.pushPrompt.execute({
      promptId,
      alias: body.label?.trim() || promptId,
      description: `Optimized via ${created.algorithm} in Prompt Studio`,
      template,
      author: "prompt-studio",
      label: "best",
      variables: [{ name: "input", type: "string", required: true }],
    });
    promptStudio = { promptId, version: pushed.version };
  }

  return { report, promptStudio };
}

async function resolveLlm(
  store: LLMJudgeIntegrationStore,
  projectId: string,
  integrationId?: string,
) {
  const row = integrationId
    ? await store.getStored(integrationId)
    : await store.defaultForProject(projectId);
  if (!row || !row.enabled) {
    throw new Error("No enabled LLM judge integration is configured.");
  }
  return {
    provider: row.provider,
    config: row.config,
    credentials: await store.credentials(row.id),
  };
}
