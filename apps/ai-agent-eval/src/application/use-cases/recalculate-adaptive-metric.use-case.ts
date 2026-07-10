import type { MetricResult } from "../../domain/evaluation";
import type { MetricFeedback } from "../../domain/metric-feedback";
import type {
  MetricRecalculationRun,
  MetricScoreComparison,
} from "../../domain/metric-recalculation";
import type { Trace, TraceId } from "../../domain/trace";
import { getMetricLevel } from "../../rubrics/llm-judge-seeds";
import type { AdaptiveMetricService } from "../adaptive-metric.service";
import type { MetricFeedbackService } from "../metric-feedback.service";
import { computeItem, type EvaluationInput } from "./execute-llm-judge-metric-run.use-case";
import { createProjectLLMJudgeClient } from "../../infrastructure/adapters/project-llm-judge-client.factory";
import type { AdaptiveMetricStore } from "../../infrastructure/persistence/adaptive-metric.store";
import type { LLMJudgeIntegrationStore } from "../../infrastructure/persistence/llm-judge-integration.store";
import type { MetricRecalculationStore } from "../../infrastructure/persistence/metric-recalculation.store";
import type {
  ObservabilityLevel,
  ObservabilityMetricStore,
} from "../../infrastructure/persistence/observability-metric.store";
import type { GetTraceUseCase } from "./get-trace.use-case";
import type { ListTracesUseCase } from "./list-traces.use-case";
import {
  filterTraceEvidenceForSpan,
  traceToEvalEvidence,
} from "../trace-evidence.mapper";

export class RecalculateAdaptiveMetricError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecalculateAdaptiveMetricError";
  }
}

type EntityTarget = {
  entityLevel: MetricFeedback["entityLevel"];
  entityId: string;
  traceId?: string | null;
  spanId?: string | null;
};

function uniqueEntities(feedback: MetricFeedback[]): EntityTarget[] {
  const seen = new Set<string>();
  const targets: EntityTarget[] = [];
  for (const row of feedback) {
    const key = `${row.entityLevel}:${row.entityId}:${row.spanId ?? ""}:${row.traceId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      entityLevel: row.entityLevel,
      entityId: row.entityId,
      traceId: row.traceId ?? null,
      spanId: row.spanId ?? null,
    });
  }
  return targets;
}

function resolveTraceId(target: EntityTarget): string | null {
  if (target.traceId) return target.traceId;
  if (target.entityLevel === "trace") return target.entityId;
  return null;
}

function observabilityEntityId(target: EntityTarget): string {
  if (target.entityLevel === "span" && target.traceId && target.spanId) {
    return `${target.traceId}-${target.spanId}`;
  }
  return target.entityId;
}

function metricResultToPayload(metric: MetricResult) {
  return {
    metric: metric.metric,
    category: metric.category,
    score: metric.score,
    passed: metric.passed,
    detail: metric.detail,
    labels: metric.labels,
    details: metric.details,
  };
}

export class RecalculateAdaptiveMetricUseCase {
  constructor(
    private readonly feedbackService: MetricFeedbackService,
    private readonly adaptiveMetricService: AdaptiveMetricService,
    private readonly adaptiveMetricStore: AdaptiveMetricStore,
    private readonly observabilityMetricStore: ObservabilityMetricStore,
    private readonly recalculationStore: MetricRecalculationStore,
    private readonly getTrace: GetTraceUseCase,
    private readonly listTraces: ListTracesUseCase,
    private readonly llmJudgeIntegrationStore: LLMJudgeIntegrationStore,
  ) {}

  async execute(params: {
    projectId: string;
    metricName: string;
    apiKey: string;
    createdBy: string;
    versionId?: string;
    scope?: "feedback";
  }): Promise<MetricRecalculationRun> {
    const level = getMetricLevel(params.metricName);
    if (!level) {
      throw new RecalculateAdaptiveMetricError(`Unknown metric: ${params.metricName}`);
    }

    const metric = await this.adaptiveMetricService.getOrCreate(
      params.projectId,
      params.metricName,
      params.createdBy,
    );
    const activeVersion = metric.activeVersion;
    if (!activeVersion) {
      throw new RecalculateAdaptiveMetricError(
        `Metric "${params.metricName}" has no active version.`,
      );
    }

    const versionId = params.versionId ?? activeVersion.id;
    const version =
      (await this.adaptiveMetricService.listVersions(metric.id)).find(
        (row) => row.id === versionId,
      ) ?? activeVersion;

    const feedback = await this.feedbackService.list({
      projectId: params.projectId,
      metricName: params.metricName,
      limit: 500,
    });
    const targets = uniqueEntities(feedback);
    if (targets.length === 0) {
      throw new RecalculateAdaptiveMetricError(
        `No feedback entities found to recalculate for "${params.metricName}".`,
      );
    }

    let run = await this.recalculationStore.create({
      projectId: params.projectId,
      metricId: metric.id,
      metricName: params.metricName,
      versionId: version.id,
      previousVersionId: version.parentVersionId ?? null,
      scope: params.scope ?? "feedback",
      totalEntities: targets.length,
      createdBy: params.createdBy,
    });

    run = { ...run, status: "running" };
    await this.recalculationStore.update(run);

    const judgeClient = await createProjectLLMJudgeClient(
      this.llmJudgeIntegrationStore,
      params.projectId,
    );
    const storedResults = await this.observabilityMetricStore.listResults(
      params.projectId,
      level as ObservabilityLevel,
    );
    const comparisons: MetricScoreComparison[] = [];

    for (const target of targets) {
      const entityStoreId = observabilityEntityId(target);
      const previous = storedResults
        .find((row) => row.entityId === entityStoreId)
        ?.metrics.find((row) => row.metric === params.metricName);

      try {
        const item = await this.buildEvaluationItem({
          target,
          level,
          apiKey: params.apiKey,
          projectId: params.projectId,
        });
        if (!item) {
          comparisons.push({
            entityLevel: target.entityLevel,
            entityId: target.entityId,
            traceId: resolveTraceId(target),
            previousScore: previous?.score ?? null,
            previousVersionId: previous?.labels?.rubric_version ?? null,
            error: buildEvidenceError(target, level),
          });
          run = {
            ...run,
            failedEntities: run.failedEntities + 1,
          };
          continue;
        }

        const results = await computeItem({
          level,
          metrics: [params.metricName],
          item,
          judgeClient,
          projectId: params.projectId,
          adaptiveMetricStore: this.adaptiveMetricStore,
        });
        const scored = results.find((row) => row.metric === params.metricName);
        if (!scored || typeof scored.score !== "number") {
          throw new Error(scored?.detail ?? "Judge did not return a score.");
        }

        const newVersionId = scored.labels?.rubric_version ?? version.id;
        const previousScore =
          typeof previous?.score === "number" ? previous.score : null;
        comparisons.push({
          entityLevel: target.entityLevel,
          entityId: target.entityId,
          traceId: resolveTraceId(target),
          previousScore,
          previousVersionId: previous?.labels?.rubric_version ?? null,
          newScore: scored.score,
          newVersionId,
          delta:
            previousScore === null ? null : Number((scored.score - previousScore).toFixed(4)),
          detail: scored.detail ?? null,
        });

        await this.observabilityMetricStore.saveResults({
          projectId: params.projectId,
          level: level as ObservabilityLevel,
          results: [
            {
              id: entityStoreId,
              metrics: [metricResultToPayload(scored)],
            },
          ],
        });

        run = {
          ...run,
          completedEntities: run.completedEntities + 1,
        };
      } catch (err) {
        comparisons.push({
          entityLevel: target.entityLevel,
          entityId: target.entityId,
          traceId: resolveTraceId(target),
          previousScore: previous?.score ?? null,
          previousVersionId: previous?.labels?.rubric_version ?? null,
          error: err instanceof Error ? err.message : "Recalculation failed",
        });
        run = {
          ...run,
          failedEntities: run.failedEntities + 1,
        };
      }
    }

    const finalStatus =
      run.failedEntities === 0
        ? "completed"
        : run.completedEntities === 0
          ? "failed"
          : "partial";

    run = {
      ...run,
      status: finalStatus,
      comparisons,
      completedAt: new Date().toISOString(),
    };
    return this.recalculationStore.update(run);
  }

  private async buildEvaluationItem(params: {
    target: EntityTarget;
    level: "span" | "trace" | "session";
    apiKey: string;
    projectId: string;
  }): Promise<EvaluationInput["items"][number] | null> {
    if (params.level === "session") {
      return this.buildSessionEvaluationItem(params);
    }

    const traceId = resolveTraceId(params.target);
    if (!traceId) return null;

    const trace = await this.getTrace.execute({
      traceId: traceId as TraceId,
      apiKey: params.apiKey,
    });
    let evidence = traceToEvalEvidence(trace);
    const agentOutput = evidence.finalOutput ?? "";
    const goldenOutput = "";

    if (params.level === "trace") {
      return {
        id: params.target.entityId,
        goldenOutput,
        agentOutput,
        trace: evidence,
      };
    }

    if (params.level === "span") {
      const spanId = params.target.spanId ?? params.target.entityId;
      evidence = resolveSpanEvidence(evidence, spanId);
      return {
        id: observabilityEntityId(params.target),
        spans: evidence.spans ?? [],
        goldenOutput,
        agentOutput: evidence.spans?.[0]?.output ?? agentOutput,
        trace: evidence,
      };
    }

    return null;
  }

  private async buildSessionEvaluationItem(params: {
    target: EntityTarget;
    apiKey: string;
    projectId: string;
  }): Promise<EvaluationInput["items"][number] | null> {
    const sessionId = params.target.entityId;

    if (params.target.traceId) {
      const fromTraceId = await this.loadTraceById(params.target.traceId, params.apiKey);
      if (fromTraceId) {
        return buildSessionItemFromTraces(sessionId, [fromTraceId]);
      }
    }

    let traces = await this.listTraces.execute({
      apiKey: params.apiKey,
      filter: {
        projectId: params.projectId,
        conversationId: sessionId,
        limit: 200,
      },
    });

    if (traces.length === 0) {
      const projectTraces = await this.listTraces.execute({
        apiKey: params.apiKey,
        filter: { projectId: params.projectId, limit: 500 },
      });
      traces = projectTraces.filter((trace) => sessionMatchesTrace(sessionId, trace));
    }

    if (traces.length === 0) {
      const traceAsSession = await this.loadTraceById(sessionId, params.apiKey);
      if (traceAsSession) {
        traces = [traceAsSession];
      }
    }

    if (traces.length === 0) {
      const globalTraces = await this.listTraces.execute({
        apiKey: params.apiKey,
        filter: { limit: 500 },
      });
      traces = globalTraces.filter((trace) => sessionMatchesTrace(sessionId, trace));
    }

    if (traces.length === 0) return null;

    return buildSessionItemFromTraces(sessionId, traces);
  }

  private async loadTraceById(
    traceId: string,
    apiKey: string,
  ): Promise<Trace | null> {
    try {
      return await this.getTrace.execute({
        traceId: traceId as TraceId,
        apiKey,
      });
    } catch {
      return null;
    }
  }
}

function buildSessionItemFromTraces(
  sessionId: string,
  traces: Trace[],
): EvaluationInput["items"][number] {
  const sorted = [...traces].sort(
    (left, right) => left.startedAt.getTime() - right.startedAt.getTime(),
  );

  return {
    id: sessionId,
    session: {
      sessionId,
      traces: sorted.map((trace) => traceToEvalEvidence(trace)),
      turnCount: sorted.length,
      completed: sorted.every((trace) => trace.status !== "failed"),
    },
  };
}

function sessionMatchesTrace(sessionId: string, trace: Trace): boolean {
  if (String(trace.id) === sessionId) return true;
  if (trace.conversationId === sessionId) return true;
  const metadata = trace.metadata ?? {};
  return (
    metadata["sessionId"] === sessionId ||
    metadata["conversationId"] === sessionId ||
    metadata["conversationSlug"] === sessionId
  );
}

function resolveSpanEvidence(
  evidence: ReturnType<typeof traceToEvalEvidence>,
  spanId: string,
) {
  const filtered = filterTraceEvidenceForSpan(evidence, spanId);
  if ((filtered.spans ?? []).length > 0) return filtered;

  const matched =
    evidence.spans?.find((span) => span.spanId === spanId) ??
    evidence.spans?.find(
      (span) =>
        span.name === spanId ||
        span.metadata?.["spanId"] === spanId ||
        span.metadata?.["span_id"] === spanId,
    );

  if (matched) {
    return filterTraceEvidenceForSpan(evidence, matched.spanId);
  }

  return evidence;
}

function buildEvidenceError(
  target: EntityTarget,
  level: "span" | "trace" | "session",
): string {
  if (level === "session") {
    return `Could not load traces for session "${target.entityId}". Ensure traces exist for this session.`;
  }
  if (!resolveTraceId(target)) {
    return "Feedback is missing traceId — re-submit feedback from the observability table.";
  }
  return "Could not load trace evidence for this entity.";
}
