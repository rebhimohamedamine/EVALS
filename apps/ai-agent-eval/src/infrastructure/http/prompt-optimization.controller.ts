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
import { runPromptOptimization } from "../../application/prompt-optimization-runner";
import type { DatasetId } from "../../domain/evaluation";

const runPromptOptimizationSchema = z.object({
  projectId: z.string().min(1),
  datasetId: z.string().min(1),
  promptTemplate: z.string().min(1).max(20_000),
  algorithm: z.enum(["GEPA", "MIPROv2"]).default("GEPA"),
  label: z.string().max(200).optional(),
  iterations: z.number().int().min(1).max(12).optional(),
  maxExamples: z.number().int().min(1).max(50).optional(),
  integrationId: z.string().min(1).optional(),
  saveToPromptStudio: z.boolean().optional().default(true),
  promptId: z.string().min(1).max(120).optional(),
});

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

    const { dataset, examples } = await deps.getDataset.execute(body.datasetId as DatasetId);
    if (dataset.projectId && dataset.projectId !== body.projectId) {
      return c.json({ error: "Dataset does not belong to this project." }, 403);
    }

    let llm = null as Awaited<ReturnType<typeof resolveLlm>> | null;
    try {
      llm = await resolveLlm(deps.llmJudgeIntegrationStore, body.projectId, body.integrationId);
    } catch {
      llm = null;
    }

    const useEvalAgent = Boolean(process.env.EVAL_AGENT_URL?.trim());
    if (!llm && !useEvalAgent) {
      return c.json(
        {
          error:
            "Configure an LLM judge integration for this project (Integrations) or set EVAL_AGENT_URL to run Prompt Studio.",
        },
        400,
      );
    }

    try {
      const created = await runPromptOptimization({
        projectId: body.projectId,
        label: body.label,
        algorithm: body.algorithm,
        promptTemplate: body.promptTemplate,
        examples,
        iterations: body.iterations,
        maxExamples: body.maxExamples,
        llm,
        useEvalAgent: !llm && useEvalAgent,
      });

      const report = await deps.store.create(created);

      let promptStudio: { promptId: string; version: number } | null = null;
      if (body.saveToPromptStudio && deps.pushPrompt) {
        const bestPrompt = created.prompts[created.bestId] as
          | { textTemplate?: string }
          | undefined;
        const template =
          typeof bestPrompt?.textTemplate === "string"
            ? bestPrompt.textTemplate
            : body.promptTemplate;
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

      return c.json({ report, promptStudio }, 201);
    } catch (error) {
      return c.json(
        {
          error: error instanceof Error ? error.message : "Prompt optimization failed.",
        },
        500,
      );
    }
  });

  app.get("/", async (c) => {
    const projectId = c.req.query("projectId");
    await requireOptionalProjectAccess(c, projectId);
    // Without an explicit projectId, requireOptionalProjectAccess above is a
    // no-op — scope to the caller's own projects instead of every project's
    // reports.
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
