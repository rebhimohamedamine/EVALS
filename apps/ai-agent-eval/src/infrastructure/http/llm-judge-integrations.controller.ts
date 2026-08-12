import { createHash, randomUUID } from "node:crypto";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type {
  LLMJudgeProvider,
  LLMMetricCostEstimate,
  LLMMetricEvaluationRun,
} from "../../domain/llm-judge-integration";
import { evaluationInputSchema } from "../../application/use-cases/execute-llm-judge-metric-run.use-case";
import {
  createConfiguredLLMJudgeClient,
  listConfiguredJudgeModels,
} from "../adapters/configured-llm-judge-client.adapter";
import { LLMJudgeIntegrationStore } from "../persistence/llm-judge-integration.store";
import { ObservabilityMetricStore } from "../persistence/observability-metric.store";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import {
  listAccessibleProjectIdsForRequest,
  requireOptionalProjectAccess,
  requireProjectAccess,
} from "./project-auth";

const providerSchema = z.enum([
  "openai",
  "anthropic",
  "gemini",
  "vertex",
  "azure_openai",
  "ollama",
  "openai_compatible",
]);

const integrationSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1),
  provider: providerSchema,
  config: z.object({
    endpoint: z.string().optional(),
    model: z.string().min(1),
    organization: z.string().optional(),
    openaiProject: z.string().optional(),
    apiVersion: z.string().optional(),
    deployment: z.string().optional(),
    googleProject: z.string().optional(),
    location: z.string().optional(),
      authMode: z.enum(["api_key", "service_account", "adc"]).optional(),
      headers: z.record(z.string(), z.string()).optional(),
      catalogProvider: z.string().optional(),
    }),
  credentials: z
    .object({
      apiKey: z.string().optional(),
      serviceAccountJson: z.string().optional(),
    })
    .optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

const createRunSchema = evaluationInputSchema.extend({
  estimateId: z.string().min(1),
});

const LLM_METRICS = new Set([
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "reasoning_quality",
  "context_precision",
  "context_recall",
  "agentic_planning_quality",
  "session_satisfaction_proxy",
  "consistency",
  "context_retention",
]);

const estimates = new Map<string, LLMMetricCostEstimate>();

function requestHash(input: z.infer<typeof evaluationInputSchema>): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function estimateTokens(input: z.infer<typeof evaluationInputSchema>) {
  const chars = JSON.stringify(input.items).length;
  return {
    prompt: Math.ceil(chars / 4) + input.items.length * 850,
    completion: input.items.length * Math.max(220, input.metrics.length * 90),
  };
}

function estimateCost(model: string, promptTokens: number, completionTokens: number): number {
  const configuredInput = Number(process.env["LLM_JUDGE_INPUT_USD_PER_1M"] ?? "2");
  const configuredOutput = Number(process.env["LLM_JUDGE_OUTPUT_USD_PER_1M"] ?? "8");
  const multiplier = /mini|flash|haiku|small/i.test(model) ? 0.25 : 1;
  return Number(
    (
      ((promptTokens * configuredInput + completionTokens * configuredOutput) /
        1_000_000) *
      multiplier
    ).toFixed(6),
  );
}

async function resolveIntegration(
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
    row,
    credentials: await store.credentials(row.id),
  };
}

export function createLLMJudgeIntegrationRoutes(
  store: LLMJudgeIntegrationStore,
  observabilityMetricStore: ObservabilityMetricStore,
) {
  const app = new Hono();

  app.get("/integrations", async (c) => {
    const projectId = c.req.query("projectId");
    await requireOptionalProjectAccess(c, projectId);
    // Without an explicit projectId, requireOptionalProjectAccess above is a
    // no-op — scope to the caller's own projects instead of every
    // project's integrations.
    const accessibleProjectIds = projectId
      ? undefined
      : await listAccessibleProjectIdsForRequest(c);
    return c.json({
      integrations: await store.list(projectId, accessibleProjectIds),
    });
  });

  app.post("/integrations", zValidator("json", integrationSchema), async (c) => {
    const body = c.req.valid("json");
    await requireProjectAccess(c, body.projectId);
    return c.json(await store.save(body), 201);
  });

  app.patch(
    "/integrations/:id",
    zValidator("json", integrationSchema),
    async (c) => {
      const existing = await store.getStored(c.req.param("id"));
      if (!existing) return c.json({ error: "Integration not found." }, 404);
      await requireProjectAccess(c, existing.projectId);
      const body = c.req.valid("json");
      if (body.projectId !== existing.projectId) {
        await requireProjectAccess(c, body.projectId);
      }
      return c.json(await store.save({ ...body, id: c.req.param("id") }));
    },
  );

  app.delete("/integrations/:id", async (c) => {
    const existing = await store.getStored(c.req.param("id"));
    if (!existing) return c.json({ error: "Integration not found." }, 404);
    await requireProjectAccess(c, existing.projectId);
    await store.remove(c.req.param("id"));
    return c.json({ deleted: true });
  });

  app.post("/integrations/:id/default", async (c) => {
    const row = await store.getStored(c.req.param("id"));
    if (!row) return c.json({ error: "Integration not found." }, 404);
    await requireProjectAccess(c, row.projectId);
    await store.setDefault(row.projectId, row.id);
    return c.json({ updated: true });
  });

  app.post("/integrations/:id/test", async (c) => {
    const row = await store.getStored(c.req.param("id"));
    if (!row) return c.json({ error: "Integration not found." }, 404);
    await requireProjectAccess(c, row.projectId);
    const client = createConfiguredLLMJudgeClient({
      provider: row.provider,
      config: row.config,
      credentials: await store.credentials(row.id),
    });
    const rubric = {
      id: "connection_test",
      version: "1",
      taskType: "connection_test",
      metrics: [{ name: "connection" }],
      buildPrompt: () => ({ system: "", user: "" }),
    };
    const result = await client.judge({
      rubric,
      interaction: {
        id: "connection-test" as never,
        task_type: "connection_test",
        env: "dev",
        app: "qwery-eval",
        agent_name: "connection-test",
        agent_version: "1",
        model_name: row.config.model,
        model_version: null,
        payload: {},
        created_at: new Date(),
      },
      prompt: {
        system:
          'Return only JSON: {"model":"configured model","overall_confidence":1,"metrics":[{"metric_name":"connection","score":1,"label":"pass","reason":"Connection succeeded","details":{}}]}',
        user: "Test the configured LLM judge connection.",
      },
    });
    return c.json({ ok: true, model: result.model });
  });

  app.get("/integrations/:id/models", async (c) => {
    const row = await store.getStored(c.req.param("id"));
    if (!row) return c.json({ error: "Integration not found." }, 404);
    await requireProjectAccess(c, row.projectId);
    const models = await listConfiguredJudgeModels({
      provider: row.provider,
      config: row.config,
      credentials: await store.credentials(row.id),
    });
    return c.json({ models });
  });

  app.post("/metric-runs/estimate", zValidator("json", evaluationInputSchema), async (c) => {
    const input = c.req.valid("json");
    await requireProjectAccess(c, input.projectId);
    if (!input.metrics.some((metric) => LLM_METRICS.has(metric))) {
      return c.json({ error: "The selection does not contain an LLM-judged metric." }, 400);
    }
    const { row } = await resolveIntegration(store, input.projectId, input.integrationId);
    const model = input.model?.trim() || row.config.model;
    const tokens = estimateTokens(input);
    const estimate: LLMMetricCostEstimate = {
      estimateId: randomUUID(),
      integrationId: row.id,
      model,
      calls: input.items.length,
      estimatedPromptTokens: tokens.prompt,
      estimatedCompletionTokens: tokens.completion,
      estimatedCostUsd: estimateCost(model, tokens.prompt, tokens.completion),
      requestHash: requestHash(input),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    };
    estimates.set(estimate.estimateId, estimate);
    return c.json(estimate);
  });

  app.post("/metric-runs", zValidator("json", createRunSchema), async (c) => {
    const body = c.req.valid("json");
    const { estimateId, ...input } = body;
    await requireProjectAccess(c, input.projectId);
    const estimate = estimates.get(estimateId);
    if (
      !estimate ||
      estimate.expiresAt < new Date().toISOString() ||
      estimate.requestHash !== requestHash(input)
    ) {
      return c.json({ error: "The cost estimate expired or the evaluation selection changed." }, 409);
    }
    const resolved = await resolveIntegration(store, input.projectId, input.integrationId);
    if (resolved.row.id !== estimate.integrationId) {
      return c.json({ error: "The selected integration changed after estimation." }, 409);
    }
    const now = new Date().toISOString();
    const run: LLMMetricEvaluationRun = {
      id: randomUUID(),
      projectId: input.projectId,
      integrationId: resolved.row.id,
      provider: resolved.row.provider as LLMJudgeProvider,
      model: estimate.model,
      level: input.level,
      metrics: input.metrics,
      status: "queued",
      totalItems: input.items.length,
      completedItems: 0,
      failedItems: 0,
      estimatedCostUsd: estimate.estimatedCostUsd,
      actualCostUsd: 0,
      promptTokens: estimate.estimatedPromptTokens,
      completionTokens: estimate.estimatedCompletionTokens,
      items: input.items.map((item) => ({
        id: item.id,
        status: "queued",
        metrics: [],
      })),
      createdAt: now,
      updatedAt: now,
    };
    await store.saveRun(run);
    estimates.delete(estimateId);
    const jobId = await enqueueJob({
      name: JOB_NAMES.LLM_JUDGE_METRIC_RUN,
      payload: {
        runId: run.id,
        input,
      },
    });
    return c.json({ ...run, jobId, status: "queued" }, 202);
  });

  app.get("/metric-runs/:id", async (c) => {
    const run = await store.getRun(c.req.param("id"));
    if (!run) return c.json({ error: "Evaluation run not found." }, 404);
    await requireProjectAccess(c, run.projectId);
    return c.json(run);
  });

  app.post("/metric-runs/:id/cancel", async (c) => {
    const run = await store.getRun(c.req.param("id"));
    if (!run) return c.json({ error: "Evaluation run not found." }, 404);
    await requireProjectAccess(c, run.projectId);
    run.status = "cancelled";
    run.updatedAt = new Date().toISOString();
    await store.saveRun(run);
    return c.json(run);
  });

  return app;
}
