import { z } from "zod";
import type {
  EvalSessionEvidence,
  EvalSpanEvidence,
  EvalTraceEvidence,
  SessionMetricName,
  SpanMetricName,
  TraceMetricName,
} from "../../domain/evaluation";
import {
  computeSessionMetrics,
  computeSpanMetrics,
  computeTraceMetrics,
} from "../../domain/evaluation";
import type { LLMMetricEvaluationRun } from "../../domain/llm-judge-integration";
import { scoreLlmJudgedMetrics } from "./score-llm-metrics";
import { createConfiguredLLMJudgeClient } from "../../infrastructure/adapters/configured-llm-judge-client.adapter";
import { LLMJudgeIntegrationStore } from "../../infrastructure/persistence/llm-judge-integration.store";
import { ObservabilityMetricStore } from "../../infrastructure/persistence/observability-metric.store";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import type { AdaptiveMetricStore } from "../../infrastructure/persistence/adaptive-metric.store";

export const LLM_METRICS = new Set([
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "reasoning_quality",
  "context_precision",
  "context_recall",
  "agentic_planning_quality",
  "goal_completion",
  "trajectory_quality",
  "answer_correctness",
  "final_answer_faithfulness",
  "session_satisfaction_proxy",
  "consistency",
  "context_retention",
  "user_correction_recovery",
]);

export const evaluationInputSchema = z.object({
  projectId: z.string().min(1),
  integrationId: z.string().optional(),
  model: z.string().optional(),
  promptOverrides: z
    .object({
      systemPrompt: z.string().min(1).optional(),
      criteriaByMetric: z.record(z.string(), z.string()).optional(),
      rubricVersion: z.string().min(1).optional(),
    })
    .optional(),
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

export type EvaluationInput = z.infer<typeof evaluationInputSchema>;

export async function computeItem(params: {
  level: "span" | "trace" | "session";
  metrics: string[];
  item: EvaluationInput["items"][number];
  judgeClient: ReturnType<typeof createConfiguredLLMJudgeClient>;
  projectId: string;
  adaptiveMetricStore?: AdaptiveMetricStore;
  promptOverrides?: EvaluationInput["promptOverrides"];
}) {
  function requireJudgeSuccess<T extends { metric: string; detail?: string }>(
    results: T[],
  ): T[] {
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
    return requireJudgeSuccess(
      await scoreLlmJudgedMetrics({
        metrics: local,
        judgeClient: params.judgeClient,
        projectId: params.projectId,
        adaptiveMetricStore: params.adaptiveMetricStore,
        promptOverrides: params.promptOverrides,
        goldenOutput: params.item.goldenOutput ?? "",
        agentOutput: params.item.agentOutput ?? String(spans[0]?.output ?? ""),
        trace: { spans },
      }),
    );
  }
  if (params.level === "trace") {
    const trace = params.item.trace as EvalTraceEvidence | undefined;
    const local = computeTraceMetrics({
      goldenOutput: params.item.goldenOutput ?? "",
      agentOutput: params.item.agentOutput ?? "",
      trace,
      metrics: params.metrics as TraceMetricName[],
    });
    return requireJudgeSuccess(
      await scoreLlmJudgedMetrics({
        metrics: local,
        judgeClient: params.judgeClient,
        projectId: params.projectId,
        adaptiveMetricStore: params.adaptiveMetricStore,
        promptOverrides: params.promptOverrides,
        goldenOutput: params.item.goldenOutput ?? "",
        agentOutput: params.item.agentOutput ?? trace?.finalOutput ?? "",
        trace,
      }),
    );
  }
  const session = params.item.session as EvalSessionEvidence;
  const local = computeSessionMetrics({
    session,
    metrics: params.metrics as SessionMetricName[],
  });
  return requireJudgeSuccess(
    await scoreLlmJudgedMetrics({
      metrics: local,
      judgeClient: params.judgeClient,
      projectId: params.projectId,
      adaptiveMetricStore: params.adaptiveMetricStore,
      promptOverrides: params.promptOverrides,
      goldenOutput: "",
      agentOutput: session.traces?.at(-1)?.finalOutput ?? "",
      session,
    }),
  );
}

export async function executeLlmJudgeMetricRun(params: {
  store: LLMJudgeIntegrationStore;
  observabilityMetricStore: ObservabilityMetricStore;
  adaptiveMetricStore?: AdaptiveMetricStore;
  run: LLMMetricEvaluationRun;
  input: EvaluationInput;
}): Promise<void> {
  const { store, observabilityMetricStore, adaptiveMetricStore, run, input } = params;
  const stored = await store.getStored(run.integrationId);
  if (!stored) {
    run.status = "failed";
    run.updatedAt = new Date().toISOString();
    await store.saveRun(run);
    throw new Error(`LLM judge integration not found: ${run.integrationId}`);
  }
  if (!stored.enabled) {
    run.status = "failed";
    run.updatedAt = new Date().toISOString();
    await store.saveRun(run);
    throw new Error(`LLM judge integration is disabled: ${stored.name}`);
  }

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
        target.metrics = (
          await computeItem({
            level: input.level,
            metrics: input.metrics,
            item,
            judgeClient,
            projectId: input.projectId,
            adaptiveMetricStore,
            promptOverrides: input.promptOverrides,
          })
        ).map((metric) => ({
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
        target.error =
          error instanceof Error ? error.message : "Evaluation failed.";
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
    (
      run.estimatedCostUsd *
      (run.completedItems / Math.max(1, run.totalItems))
    ).toFixed(6),
  );
  run.updatedAt = new Date().toISOString();
  await store.saveRun(run);
  publishDashboardEvent({
    type: "judge.metric.completed",
    projectId: run.projectId,
    runId: run.id,
    status: run.status,
  });
}
