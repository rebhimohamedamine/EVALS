import {
  newEvaluationResultId,
  type EvaluationResult,
  type MetricResult,
} from "../../domain/evaluation";
import type { Monitor, MonitorEvalResult, MonitorId } from "../../domain/monitor";
import type { InteractionId } from "../../domain/interaction";
import { monitorRunId } from "../../domain/monitor";
import type { TraceRepository } from "../../domain/ports/trace-repository.port";
import type { TraceId } from "../../domain/trace";
import { EvaluateTracesDirectlyUseCase } from "./evaluate-traces-directly.use-case";
import { getRubricById } from "../../rubrics";
import { createLLMJudgeClient } from "../../infrastructure/adapters/llm-judge-client.adapter";
import type { ClickHouseClient } from "../../infrastructure/clickhouse/client";
import { writeEvalResultsToClickHouse } from "../../infrastructure/clickhouse/clickhouse-eval-results.writer";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import { readCollection, updateCollection } from "../../infrastructure/persistence/json-file-store";

const MONITOR_RESULTS_FILE = "monitor-eval-results.json";

export type EvaluateTraceMonitorCommand = {
  monitorId: MonitorId;
  traceId: TraceId;
  apiKey: string;
};

export class EvaluateTraceMonitorUseCase {
  constructor(
    private readonly traceRepository: TraceRepository,
    private readonly evaluateTracesDirectly: EvaluateTracesDirectlyUseCase,
    private readonly clickHouseClient: ClickHouseClient | null,
  ) {}

  async execute(
    command: EvaluateTraceMonitorCommand,
    monitor: Monitor,
  ): Promise<MonitorEvalResult> {
    const trace = await this.traceRepository.findById(
      command.traceId,
      command.apiKey,
    );
    if (!trace) {
      throw new Error(`Trace not found: ${command.traceId}`);
    }

    const rubricId = monitor.rubricId ?? monitor.metricPackId ?? "trace_metrics_v1";
    const rubric = getRubricById(rubricId);
    let metrics: MetricResult[] = [];
    let score = 0;
    let passed = false;

    if (rubric) {
      const judgeClient = createLLMJudgeClient();
      const prompt = rubric.buildPrompt({
        id: trace.id as unknown as InteractionId,
        timestamp: trace.startedAt,
        tenantId: trace.projectId,
        app: "monitor",
        env: "online",
        agentName: trace.agentVersion,
        agentVersion: trace.agentVersion,
        modelName: trace.modelName,
        modelVersion: trace.modelName,
        sessionId: trace.conversationId,
        turnIndex: 0,
        taskType: rubric.id,
        payload: {
          user_message:
            typeof trace.input === "string"
              ? trace.input
              : JSON.stringify(trace.input),
          assistant_message:
            typeof trace.output === "string"
              ? trace.output
              : JSON.stringify(trace.output ?? ""),
        },
      });

      const judged = await judgeClient.judge({
        rubric,
        interaction: {
          id: trace.id as unknown as InteractionId,
          task_type: rubric.id,
          env: "online",
          app: "monitor",
          agent_name: trace.agentVersion,
          agent_version: trace.agentVersion,
          model_name: trace.modelName,
          model_version: trace.modelName,
          payload: {
            user_message:
              typeof trace.input === "string"
                ? trace.input
                : JSON.stringify(trace.input),
            assistant_message:
              typeof trace.output === "string"
                ? trace.output
                : JSON.stringify(trace.output ?? ""),
          },
          created_at: trace.startedAt,
        },
        prompt,
      });

      metrics = judged.metrics.map((metric) => ({
        metric: metric.metricName as never,
        category: "overall",
        score: metric.score,
        passed: metric.score >= 0.5,
        detail: metric.reason ?? undefined,
      }));
      score =
        metrics.length === 0
          ? 0
          : metrics.reduce((sum, metric) => sum + metric.score, 0) /
            metrics.length;
      passed = metrics.every((metric) => metric.passed) && score >= 0.5;
    } else {
      const direct = await this.evaluateTracesDirectly.execute({
        apiKey: command.apiKey,
        items: [{ traceId: command.traceId }],
        metrics: {
          overall: ["correctness", "reasoning", "efficiency", "safety"],
        },
      });
      const result = direct.results[0];
      if (!result) throw new Error("Monitor eval produced no result");
      metrics = result.metrics.map((metric) => ({
        metric: metric.metric as MetricResult["metric"],
        category: metric.category,
        score: metric.score,
        passed: metric.passed,
        detail: metric.detail,
      }));
      score = result.score;
      passed = result.passed;
    }

    const runId = monitorRunId(monitor.id, command.traceId);
    const evalResult: EvaluationResult = {
      id: newEvaluationResultId(),
      runId: runId as never,
      exampleId: command.traceId as never,
      agentOutput:
        typeof trace.output === "string"
          ? trace.output
          : JSON.stringify(trace.output ?? ""),
      metrics,
      createdAt: new Date(),
    };

    if (this.clickHouseClient) {
      await writeEvalResultsToClickHouse({
        client: this.clickHouseClient,
        projectId: monitor.projectId,
        results: [evalResult],
      });
    }

    const monitorResult: MonitorEvalResult = {
      id: evalResult.id,
      monitorId: monitor.id,
      projectId: monitor.projectId,
      traceId: command.traceId,
      runId,
      score,
      passed,
      metrics: metrics.map((metric) => ({
        metric: String(metric.metric),
        score: metric.score,
        passed: metric.passed,
        detail: metric.detail,
      })),
      createdAt: evalResult.createdAt.toISOString(),
    };

    await updateCollection<MonitorEvalResult>(MONITOR_RESULTS_FILE, (rows) => [
      monitorResult,
      ...rows.filter(
        (row) =>
          !(
            row.monitorId === monitor.id && row.traceId === command.traceId
          ),
      ),
    ]);

    publishDashboardEvent({
      type: "monitor.eval.completed",
      projectId: monitor.projectId,
      monitorId: monitor.id,
      traceId: command.traceId,
      score,
      passed,
    });

    publishDashboardEvent({
      type: "eval.run.completed",
      projectId: monitor.projectId,
      runId,
      status: passed ? "passed" : "failed",
    });

    return monitorResult;
  }
}

export async function listMonitorEvalResults(params: {
  monitorId: string;
  limit?: number;
}): Promise<MonitorEvalResult[]> {
  const rows = await readCollection<MonitorEvalResult>(MONITOR_RESULTS_FILE);
  return rows
    .filter((row) => row.monitorId === params.monitorId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, params.limit ?? 100);
}
