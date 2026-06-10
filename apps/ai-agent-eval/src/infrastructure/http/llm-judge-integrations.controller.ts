import { createHash, randomUUID } from "node:crypto";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  computeSessionMetrics,
  computeSpanMetrics,
  computeTraceMetrics,
  type EvalSessionEvidence,
  type EvalSpanEvidence,
  type EvalTraceEvidence,
  type SessionMetricName,
  type SpanMetricName,
  type TraceMetricName,
} from "../../domain/evaluation";
import type {
  LLMJudgeProvider,
  LLMMetricCostEstimate,
  LLMMetricEvaluationRun,
} from "../../domain/llm-judge-integration";
import { scoreLlmJudgedMetrics } from "../../application/use-cases/score-llm-metrics";
import {
  createConfiguredLLMJudgeClient,
  listConfiguredJudgeModels,
} from "../adapters/configured-llm-judge-client.adapter";
import { LLMJudgeIntegrationStore } from "../persistence/llm-judge-integration.store";
import { ObservabilityMetricStore } from "../persistence/observability-metric.store";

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

const evaluationInputSchema = z.object({
  projectId: z.string().min(1),
  integrationId: z.string().optional(),
  model: z.string().optional(),
  level: z.enum(["span", "trace", "session"]),
  metrics: z.array(z.string()).min(1),
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        spans: z.array(z.record(z.string(), z.unknown())).optional(),
        goldenOutput: z.string().optional(),
        agentOutput: z.string().optional(),
        trace: z.record(z.string(), z.unknown()).optional(),
        session: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .min(1),
});

const createRunSchema = evaluationInputSchema.extend({
  estimateId: z.string().min(1),
});

const LLM_METRICS = new Set([
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "hallucination_rate",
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
  if (!row || row.projectId !== projectId || !row.enabled) {
    throw new Error("No enabled LLM judge integration is configured for this project.");
  }
  return {
    row,
    credentials: await store.credentials(row.id),
  };
}

async function computeItem(params: {
  level: "span" | "trace" | "session";
  metrics: string[];
  item: z.infer<typeof evaluationInputSchema>["items"][number];
  judgeClient: ReturnType<typeof createConfiguredLLMJudgeClient>;
}) {
  function requireJudgeSuccess<T extends { metric: string; detail?: string }>(results: T[]): T[] {
    const failed = results.find(
      (metric) =>
        LLM_METRICS.has(metric.metric) &&
        (metric.detail?.startsWith("LLM judge failed:") ||
          metric.detail === "LLM judge did not return this metric" ||
          metric.detail === "Metric requires LLM judge execution"),
    );
    if (failed) throw new Error(failed.detail);
    return results;
  }
  if (params.level === "span") {
    const spans = (params.item.spans ?? []) as EvalSpanEvidence[];
    const local = computeSpanMetrics({
      spans,
      metrics: params.metrics as SpanMetricName[],
    });
    return requireJudgeSuccess(await scoreLlmJudgedMetrics({
      metrics: local,
      judgeClient: params.judgeClient,
      goldenOutput: params.item.goldenOutput ?? "",
      agentOutput: params.item.agentOutput ?? String(spans[0]?.output ?? ""),
      trace: { spans },
    }));
  }
  if (params.level === "trace") {
    const trace = params.item.trace as EvalTraceEvidence | undefined;
    const local = computeTraceMetrics({
      goldenOutput: params.item.goldenOutput ?? "",
      agentOutput: params.item.agentOutput ?? "",
      trace,
      metrics: params.metrics as TraceMetricName[],
    });
    return requireJudgeSuccess(await scoreLlmJudgedMetrics({
      metrics: local,
      judgeClient: params.judgeClient,
      goldenOutput: params.item.goldenOutput ?? "",
      agentOutput: params.item.agentOutput ?? trace?.finalOutput ?? "",
      trace,
    }));
  }
  const session = params.item.session as EvalSessionEvidence;
  const local = computeSessionMetrics({
    session,
    metrics: params.metrics as SessionMetricName[],
  });
  return requireJudgeSuccess(await scoreLlmJudgedMetrics({
    metrics: local,
    judgeClient: params.judgeClient,
    goldenOutput: "",
    agentOutput: session.traces?.at(-1)?.finalOutput ?? "",
    session,
  }));
}

async function executeRun(
  store: LLMJudgeIntegrationStore,
  observabilityMetricStore: ObservabilityMetricStore,
  run: LLMMetricEvaluationRun,
  input: z.infer<typeof evaluationInputSchema>,
) {
  const stored = await store.getStored(run.integrationId);
  if (!stored) return;
  const credentials = await store.credentials(stored.id);
  const judgeClient = createConfiguredLLMJudgeClient({
    provider: stored.provider,
    config: { ...stored.config, model: run.model },
    credentials,
  });
  run.status = "running";
  run.updatedAt = new Date().toISOString();
  await store.saveRun(run);

  let cursor = 0;
  let cancelled = false;
  async function worker() {
    while (cursor < input.items.length && !cancelled) {
      const storedRun = await store.getRun(run.id);
      if (storedRun?.status === "cancelled") {
        cancelled = true;
        break;
      }
      if (cursor >= input.items.length) break;
      const index = cursor++;
      const item = input.items[index]!;
      const target = run.items[index]!;
      target.status = "running";
      await store.saveRun({ ...run, updatedAt: new Date().toISOString() });
      try {
        target.metrics = (await computeItem({
          level: input.level,
          metrics: input.metrics,
          item,
          judgeClient,
        })).map((metric) => ({
          metric: metric.metric,
          score: metric.score,
          passed: metric.passed,
          detail: metric.detail,
          labels: metric.labels,
          details: metric.details,
        }));
        target.status = "completed";
        run.completedItems += 1;
      } catch (error) {
        target.status = "failed";
        target.error = error instanceof Error ? error.message : "Evaluation failed.";
        run.failedItems += 1;
      }
      run.updatedAt = new Date().toISOString();
      await store.saveRun(run);
      if (target.metrics.length > 0) {
        await observabilityMetricStore.saveResults({
          projectId: run.projectId,
          level: run.level,
          results: [{ id: target.id, metrics: target.metrics }],
        });
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(2, input.items.length) }, () => worker()),
  );
  if (cancelled) {
    run.status = "cancelled";
  } else {
    run.status =
      run.failedItems === 0
        ? "completed"
        : run.completedItems > 0
          ? "partially_completed"
          : "failed";
  }
  run.actualCostUsd = Number(
    (run.estimatedCostUsd * (run.completedItems / Math.max(1, run.totalItems))).toFixed(6),
  );
  run.updatedAt = new Date().toISOString();
  await store.saveRun(run);
}

export function createLLMJudgeIntegrationRoutes(
  store: LLMJudgeIntegrationStore,
  observabilityMetricStore: ObservabilityMetricStore,
) {
  const app = new Hono();

  app.get("/integrations", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    return c.json({ integrations: await store.list(projectId) });
  });

  app.post("/integrations", zValidator("json", integrationSchema), async (c) => {
    return c.json(await store.save(c.req.valid("json")), 201);
  });

  app.patch(
    "/integrations/:id",
    zValidator("json", integrationSchema),
    async (c) => c.json(await store.save({ ...c.req.valid("json"), id: c.req.param("id") })),
  );

  app.delete("/integrations/:id", async (c) => {
    await store.remove(c.req.param("id"));
    return c.json({ deleted: true });
  });

  app.post("/integrations/:id/default", async (c) => {
    const row = await store.getStored(c.req.param("id"));
    if (!row) return c.json({ error: "Integration not found." }, 404);
    await store.setDefault(row.projectId, row.id);
    return c.json({ updated: true });
  });

  app.post("/integrations/:id/test", async (c) => {
    const row = await store.getStored(c.req.param("id"));
    if (!row) return c.json({ error: "Integration not found." }, 404);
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
    const models = await listConfiguredJudgeModels({
      provider: row.provider,
      config: row.config,
      credentials: await store.credentials(row.id),
    });
    return c.json({ models });
  });

  app.post("/metric-runs/estimate", zValidator("json", evaluationInputSchema), async (c) => {
    const input = c.req.valid("json");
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
    setTimeout(
      () => void executeRun(store, observabilityMetricStore, run, input),
      0,
    );
    return c.json(run, 202);
  });

  app.get("/metric-runs/:id", async (c) => {
    const run = await store.getRun(c.req.param("id"));
    return run ? c.json(run) : c.json({ error: "Evaluation run not found." }, 404);
  });

  app.post("/metric-runs/:id/cancel", async (c) => {
    const run = await store.getRun(c.req.param("id"));
    if (!run) return c.json({ error: "Evaluation run not found." }, 404);
    run.status = "cancelled";
    run.updatedAt = new Date().toISOString();
    await store.saveRun(run);
    return c.json(run);
  });

  return app;
}
