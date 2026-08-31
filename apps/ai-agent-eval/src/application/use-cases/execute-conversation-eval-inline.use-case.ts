import { newConversationEvalResultId } from "../../domain/conversation-eval";
import type {
  ConversationEvalResult,
  ConversationEvalRunId,
  ConversationMessage,
  ConversationMetricResult,
  ConversationTurnResult,
} from "../../domain/conversation-eval";
import {
  averageQualityScore,
  computeSessionMetrics,
  createDatasetExample,
  newDatasetId,
  PASS_THRESHOLD,
  SESSION_METRICS,
} from "../../domain/evaluation";
import type {
  EvalSessionEvidence,
  EvalTraceEvidence,
  SessionMetricName,
  MetricCategory,
  MetricName,
  MetricResult,
} from "../../domain/evaluation";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import { ConversationEvalRunNotFoundError } from "../evaluation-errors";
import type { LLMJudgeClient } from "./judge-interaction.use-case";
import { scoreLlmJudgedMetrics } from "./score-llm-metrics";
import { CaseMetricScorer } from "../case-metric-scorer";
import { filterConversationExamplesToCurrentVersion } from "../../domain/dataset-version";
import {
  analyzeConversationTrajectory,
  detectConversationTurnFailures,
  type ConversationStopReason,
  type ConversationToolCall,
  type ConversationTrajectorySummary,
  type ConversationTrajectoryTurn,
} from "../../domain/conversation-trajectory";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ConversationInlineTurnOutput = {
  agentResponse: string;
  durationMs?: number;
  trace?: EvalTraceEvidence;
  messages?: ConversationMessage[];
  toolCalls?: ConversationToolCall[];
  stateBefore?: Record<string, unknown>;
  stateAfter?: Record<string, unknown>;
  goalProgress?: number;
  customMetrics?: {
    name: string;
    score: number;
    passed: boolean;
    detail?: string;
  }[];
};

export type ConversationInlineOutput = {
  exampleId: string;
  turns: ConversationInlineTurnOutput[];
  session?: EvalSessionEvidence;
  stopReason?: ConversationStopReason;
};

export type ExecuteConversationEvalInlineCommand = {
  runId: ConversationEvalRunId;
  outputs: ConversationInlineOutput[];
};

export type ConversationInlineCaseResult = {
  exampleId: string;
  turns: ConversationTurnResult[];
  conversationMetrics: ConversationMetricResult[];
  overallScore: number;
  passed: boolean;
  trajectory?: ConversationTrajectorySummary;
  error?: string;
};

export type ExecuteConversationEvalInlineResult = {
  runId: ConversationEvalRunId;
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: ConversationInlineCaseResult[];
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

function turnDurationMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

const SESSION_METRIC_NAMES = new Set<string>(SESSION_METRICS);

function isSessionMetricName(metric: string): metric is SessionMetricName {
  return SESSION_METRIC_NAMES.has(metric);
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class ExecuteConversationEvalInlineUseCase {
  constructor(
    private readonly datasetRepo: ConversationDatasetRepository,
    private readonly evalRepo: ConversationEvalRepository,
    private readonly llmJudgeClient?: LLMJudgeClient,
    private readonly metricScorer = new CaseMetricScorer(llmJudgeClient),
  ) {}

  async execute(
    command: ExecuteConversationEvalInlineCommand,
  ): Promise<ExecuteConversationEvalInlineResult> {
    const { runId, outputs } = command;

    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new ConversationEvalRunNotFoundError(runId);

    const dataset = await this.datasetRepo.findDatasetById(run.datasetId);
    const allExamples = await this.datasetRepo.listExamples(run.datasetId);
    const examples = dataset
      ? filterConversationExamplesToCurrentVersion(dataset, allExamples)
      : allExamples;
    const exampleMap = new Map(
      examples.map((e) => [e.id as string, e] as const),
    );

    await this.evalRepo.updateRunStatus(runId, "running", {
      startedAt: new Date(),
    });

    let passedCount = 0;
    let totalScore = 0;
    const resultRows: ConversationInlineCaseResult[] = [];

    for (const output of outputs) {
      const example = exampleMap.get(output.exampleId);

      if (!example) {
        resultRows.push({
          exampleId: output.exampleId,
          turns: [],
          conversationMetrics: [],
          overallScore: 0,
          passed: false,
          error: `Conversation example not found: ${output.exampleId}`,
        });
        continue;
      }

      const maxTurns = Math.max(example.turns.length, output.turns.length);
      const turnResults: ConversationTurnResult[] = [];
      const transcript: ConversationMessage[] = [];
      const trajectoryTurns: ConversationTrajectoryTurn[] = [];

      for (let i = 0; i < maxTurns; i++) {
        const expected = example.turns[i];
        const actual = output.turns[i];

        const userMessage = expected?.input ?? "";
        const goldenResponse = expected?.groundTruth ?? "";
        const agentResponse = actual?.agentResponse ?? "";
        const requiredStateKeys = stringArray(
          expected?.metadata?.["requiredStateKeys"],
        );
        const trajectoryTurn: ConversationTrajectoryTurn = {
          turnIndex: i,
          userMessage,
          assistantMessage: agentResponse,
          toolCalls: actual?.toolCalls,
          stateBefore: actual?.stateBefore,
          stateAfter: actual?.stateAfter,
          requiredStateKeys,
          goalProgress: actual?.goalProgress,
          ...(!actual ? { error: `Missing agent output for turn ${i}` } : {}),
        };
        trajectoryTurns.push(trajectoryTurn);
        const failureModes = detectConversationTurnFailures(trajectoryTurn);

        const turnExample = createDatasetExample({
          datasetId: newDatasetId(),
          input: userMessage,
          context: JSON.stringify(example.metadata),
          goldenOutput: goldenResponse,
          metadata: {
            ...example.metadata,
            ...(expected?.metadata ?? {}),
          },
        });
        const builtInMetrics =
          goldenResponse.length > 0
            ? (
                await this.metricScorer.score({
                  example: turnExample,
                  goldenOutput: goldenResponse,
                  agentOutput: agentResponse,
                  metrics: run.perTurnMetrics,
                  trace: actual?.trace,
                })
              ).metrics
            : [];

        const customMetrics: MetricResult[] = (actual?.customMetrics ?? []).map(
          (cm) => ({
            metric: cm.name as MetricName,
            category: "custom" as MetricCategory,
            score: clamp01(cm.score),
            passed: cm.passed,
            ...(cm.detail ? { detail: cm.detail } : {}),
          }),
        );

        const allTurnMetrics = [...builtInMetrics, ...customMetrics];
        const turnScore = averageQualityScore(allTurnMetrics);

        const turnResult: ConversationTurnResult = {
          turnIndex: i,
          userMessage,
          agentResponse,
          goldenResponse,
          turnMetrics: allTurnMetrics,
          turnScore,
          durationMs: turnDurationMs(actual?.durationMs),
          ...(actual?.toolCalls ? { toolCalls: actual.toolCalls } : {}),
          ...(actual?.stateBefore ? { stateBefore: actual.stateBefore } : {}),
          ...(actual?.stateAfter ? { stateAfter: actual.stateAfter } : {}),
          ...(requiredStateKeys.length > 0 ? { requiredStateKeys } : {}),
          ...(actual?.goalProgress === undefined
            ? {}
            : { goalProgress: clamp01(actual.goalProgress) }),
          ...(failureModes.length > 0 ? { failureModes } : {}),
          ...(actual ? {} : { error: `Missing agent output for turn ${i}` }),
        };
        turnResults.push(turnResult);

        if (actual?.messages?.length) {
          transcript.push(
            ...actual.messages.map((message) => ({ ...message, turnIndex: i })),
          );
        } else {
          transcript.push({ role: "user", content: userMessage, turnIndex: i });
          transcript.push({
            role: "assistant",
            content: agentResponse,
            turnIndex: i,
          });
          for (const toolCall of actual?.toolCalls ?? []) {
            transcript.push({
              role: "tool",
              name: toolCall.name,
              content:
                toolCall.error ??
                JSON.stringify(toolCall.result ?? toolCall.arguments ?? null),
              turnIndex: i,
            });
          }
        }
      }

      const trajectory = analyzeConversationTrajectory(
        trajectoryTurns,
        output.stopReason ?? null,
      );
      const derivedTraces: EvalTraceEvidence[] = output.turns.map(
        (turn, index) =>
          turn.trace ?? {
            finalOutput: turn.agentResponse,
            expectedOutput: example.turns[index]?.groundTruth,
          },
      );
      const sessionEvidence: EvalSessionEvidence = {
        turnCount: maxTurns,
        completed:
          output.turns.length >= example.turns.length &&
          output.turns.every((turn) => turn.agentResponse.trim().length > 0),
        ...output.session,
        traces: output.session?.traces ?? derivedTraces,
        metadata: {
          ...example.metadata,
          ...(output.session?.metadata ?? {}),
          conversationGoal: example.metadata["goal"] ?? null,
          trajectory,
          stateTransitions: trajectoryTurns.map((turn) => ({
            turnIndex: turn.turnIndex,
            stateBefore: turn.stateBefore,
            stateAfter: turn.stateAfter,
          })),
        },
      };
      const requestedSessionMetrics = run.conversationMetrics.filter(isSessionMetricName);
      let sessionMetrics = computeSessionMetrics({
        session: sessionEvidence,
        metrics: requestedSessionMetrics,
      });
      sessionMetrics = await scoreLlmJudgedMetrics({
        metrics: sessionMetrics,
        judgeClient: this.llmJudgeClient,
        example: {
          id: example.id,
          input: example.turns.map((turn) => turn.input).join("\n"),
          context: null,
          goldenOutput: example.turns
            .map((turn) => turn.groundTruth)
            .join("\n"),
        },
        goldenOutput: example.turns.map((turn) => turn.groundTruth).join("\n"),
        agentOutput: transcript
          .filter((message) => message.role === "assistant")
          .map((message) => message.content)
          .join("\n"),
        session: sessionEvidence,
        transcript,
      });
      sessionMetrics = sessionMetrics.filter(
        (metric) => metric.detail !== "No execution evidence supplied",
      );
      const trajectoryMetrics: ConversationMetricResult[] = [
        {
          metric: "conversation_trajectory_score",
          category: "session",
          level: "session",
          component: "code",
          kind: "score",
          score: trajectory.score,
          passed: trajectory.score >= PASS_THRESHOLD,
          detail:
            trajectory.failureModes.length > 0
              ? `failure modes: ${trajectory.failureModes.join(", ")}`
              : "trajectory completed without detected failure modes",
        },
        {
          metric: "conversation_failure_mode",
          category: "session",
          level: "session",
          component: "code",
          kind: "classification",
          score: trajectory.failureModes.length === 0 ? 1 : 0,
          passed: trajectory.failureModes.length === 0,
          value:
            trajectory.failureModes.length > 0
              ? trajectory.failureModes.join(",")
              : "none",
          unit: "label",
        },
        ...(trajectory.goalProgress === null
          ? []
          : [
              {
                metric: "goal_progress",
                category: "session",
                level: "session",
                component: "code",
                kind: "measurement",
                score: 1,
                passed: true,
                value: trajectory.goalProgress,
                unit: "ratio",
              } satisfies ConversationMetricResult,
            ]),
      ];
      const allConversationMetrics: ConversationMetricResult[] = [
        ...sessionMetrics,
        ...trajectoryMetrics,
      ];

      const overallScore = avg([
        ...turnResults
          .filter((turn) =>
            turn.turnMetrics.some((metric) => metric.kind !== "measurement"),
          )
          .map((turn) => turn.turnScore),
        ...allConversationMetrics
          .filter((metric) => metric.kind !== "measurement")
          .map((metric) => metric.score),
      ]);
      const passed = overallScore >= PASS_THRESHOLD;

      totalScore += overallScore;
      if (passed) passedCount++;

      const evalResult: ConversationEvalResult = {
        id: newConversationEvalResultId(),
        runId,
        exampleId: example.id,
        turns: turnResults,
        conversationMetrics: allConversationMetrics,
        overallScore,
        passed,
        trajectory,
        createdAt: new Date(),
      };
      await this.evalRepo.saveResult(evalResult);

      resultRows.push({
        exampleId: output.exampleId,
        turns: turnResults,
        conversationMetrics: allConversationMetrics,
        overallScore,
        passed,
        trajectory,
      });
    }

    await this.evalRepo.updateRunStatus(runId, "completed", {
      completedAt: new Date(),
    });

    const avgScore =
      outputs.length > 0
        ? Math.round((totalScore / outputs.length) * 1000) / 1000
        : 0;

    return {
      runId,
      total: outputs.length,
      passed: passedCount,
      failed: outputs.length - passedCount,
      avgScore,
      results: resultRows,
    };
  }
}
