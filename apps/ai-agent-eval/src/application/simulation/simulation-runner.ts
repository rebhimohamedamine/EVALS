import type { AgentExecutorPort } from "../../domain/ports/agent-executor.port";
import type { MetricResult, TraceMetricName } from "../../domain/evaluation";
import { computeTraceMetrics } from "../../domain/evaluation";
import {
  analyzeConversationTrajectory,
  type ConversationTrajectoryTurn,
} from "../../domain/conversation-trajectory";
import type {
  CreateTraceUseCase,
  AddStepUseCase,
  CompleteTraceUseCase,
} from "../index";
import type { LLMJudgeClient } from "../use-cases/judge-interaction.use-case";
import { scoreLlmJudgedMetrics } from "../use-cases/score-llm-metrics";
import { evaluateSimulationStop } from "./evaluate-stop";
import { generateUserMessage } from "./user-simulator";
import { judgeSimulationTurn } from "./step-judge";
import type {
  SimulationRunRequest,
  SimulationRunResult,
  SimulationStopReason,
  SimulationTurn,
  SimulationTrajectoryMetric,
} from "./simulation.types";

function extractToolCalls(
  agentMessage: string,
): Array<{ name: string; arguments?: unknown }> {
  const toolMatch = agentMessage.match(/tool[_\s-]?call[:\s]+([a-zA-Z0-9_\-]+)/i);
  if (toolMatch?.[1]) {
    return [{ name: toolMatch[1], arguments: {} }];
  }
  if (/search|query|lookup|fetch/i.test(agentMessage)) {
    return [{ name: "lookup", arguments: { query: agentMessage.slice(0, 80) } }];
  }
  return [];
}

function hasResponseLoop(turns: ReadonlyArray<SimulationTurn>): boolean {
  const seen = new Set<string>();
  for (const turn of turns) {
    const normalised = turn.agentMessage.trim().toLowerCase().replace(/\s+/g, " ");
    if (normalised.length < 16) continue;
    if (seen.has(normalised)) return true;
    seen.add(normalised);
  }
  return false;
}

function toTrajectoryMetrics(
  metrics: MetricResult[],
): SimulationTrajectoryMetric[] {
  return metrics.map((metric) => ({
    metric: metric.metric,
    score: metric.score,
    passed: metric.passed,
    ...(metric.detail ? { detail: metric.detail } : {}),
  }));
}

export class SimulationRunner {
  constructor(
    private readonly createTrace: CreateTraceUseCase,
    private readonly addStep: AddStepUseCase,
    private readonly completeTrace: CompleteTraceUseCase,
    private readonly agentExecutor: AgentExecutorPort,
    private readonly llmJudgeClient?: LLMJudgeClient,
  ) {}

  async run(request: SimulationRunRequest): Promise<SimulationRunResult> {
    const maxTurns = Math.max(1, Math.min(request.maxTurns, 20));
    const stopConditions = request.stopConditions ?? [
      { type: "user_done" as const },
      { type: "goal_satisfied" as const, minScore: 0.8, confirmTurns: 1 },
      { type: "max_turns" as const },
    ];
    const trajectoryMetricNames = (request.trajectoryMetrics ?? [
      "goal_completion",
      "trajectory_quality",
    ]) as TraceMetricName[];
    const targetRef =
      request.target.kind === "url"
        ? request.target.url
        : request.target.connectorId;
    const policy = request.policy ?? {
      persona: "a realistic end user",
      goal: request.scenarioDescription,
    };

    const trace = await this.createTrace.execute({
      apiKey: request.apiKey,
      projectId: request.projectId,
      conversationId: request.conversationId ?? `sim-${crypto.randomUUID()}`,
      agentVersion: "simulation",
      modelName: "simulation-runner",
      input: {
        scenario: request.scenarioDescription,
        criteria: request.criteria,
        target: request.target,
        policy,
      },
      metadata: {
        source: "simulation",
        maxTurns: String(maxTurns),
      },
    });

    const turns: SimulationTurn[] = [];
    const conversationHistory: Array<{ role: "user" | "assistant"; content: string }> =
      [];
    const recentGoalScores: number[] = [];
    let stopReason: SimulationStopReason = "max_turns";
    let agentError: string | undefined;

    for (let turnIndex = 0; turnIndex < maxTurns; turnIndex += 1) {
      const userTurn = await generateUserMessage({
        scenarioDescription: request.scenarioDescription,
        criteria: request.criteria,
        turnIndex,
        maxTurns,
        conversationHistory,
        policy,
      });

      if (userTurn.done && userTurn.message.trim().length === 0) {
        stopReason = "user_done";
        break;
      }

      let agentMessage = "";
      try {
        const agentResponse = await this.agentExecutor.executeAgent(
          userTurn.message,
          JSON.stringify({
            scenario: request.scenarioDescription,
            criteria: request.criteria,
            history: conversationHistory,
            policy,
          }),
          targetRef,
        );
        agentMessage = agentResponse.output;
      } catch (err) {
        agentError = err instanceof Error ? err.message : String(err);
        agentMessage = "";
      }

      conversationHistory.push({ role: "user", content: userTurn.message });
      conversationHistory.push({ role: "assistant", content: agentMessage });

      const now = new Date();
      await this.addStep.execute({
        traceId: trace.id,
        apiKey: request.apiKey,
        type: "llm_call",
        name: `simulation-turn-${turnIndex + 1}`,
        input: userTurn.message,
        output: agentMessage,
        latencyMs: 1,
        startedAt: now,
        endedAt: now,
        metadata: { turnIndex },
      });

      const toolCalls = extractToolCalls(agentMessage);
      for (const toolCall of toolCalls) {
        const toolNow = new Date();
        await this.addStep.execute({
          traceId: trace.id,
          apiKey: request.apiKey,
          type: "tool_call",
          name: toolCall.name,
          input: toolCall.arguments ?? {},
          output: { status: "ok" },
          latencyMs: 1,
          startedAt: toolNow,
          endedAt: toolNow,
          metadata: { turnIndex },
        });
      }

      const judge = await judgeSimulationTurn({
        scenarioDescription: request.scenarioDescription,
        criteria: request.criteria,
        turnIndex,
        userMessage: userTurn.message,
        agentMessage,
        conversationHistory,
        goal: policy.goal,
      });

      turns.push({
        turnIndex,
        userMessage: userTurn.message,
        agentMessage,
        toolCalls,
        judgeScore: judge.score,
        judgePassed: judge.passed,
        judgeDetail: judge.detail,
        goalProgress: judge.goalProgress ?? judge.score,
      });
      recentGoalScores.push(judge.goalProgress ?? judge.score);

      const reason = evaluateSimulationStop({
        conditions: stopConditions,
        turnIndex,
        maxTurns,
        userDone: userTurn.done,
        recentGoalScores,
        lastTurnPassed: judge.passed,
        agentError: Boolean(agentError),
        loopDetected: hasResponseLoop(turns),
      });
      if (reason) {
        stopReason = reason;
        break;
      }
    }

    const trajectoryTurns: ConversationTrajectoryTurn[] = turns.map((turn) => ({
      turnIndex: turn.turnIndex,
      userMessage: turn.userMessage,
      assistantMessage: turn.agentMessage,
      toolCalls: turn.toolCalls,
      goalProgress: turn.goalProgress,
      ...(agentError && turn.turnIndex === turns.length - 1
        ? { error: agentError }
        : {}),
    }));
    const trajectory = analyzeConversationTrajectory(
      trajectoryTurns,
      stopReason === "goal_satisfied" || stopReason === "user_done"
        ? "goal_reached"
        : stopReason === "loop_detected"
          ? "loop_detected"
          : stopReason === "agent_error"
            ? "agent_error"
            : "max_turns",
    );

    let scoredTrajectory: MetricResult[] = computeTraceMetrics({
      goldenOutput: policy.goal,
      agentOutput: turns.map((turn) => turn.agentMessage).join("\n"),
      metrics: trajectoryMetricNames,
      trace: {
        finalOutput: turns.at(-1)?.agentMessage ?? "",
        expectedOutput: policy.goal,
        spans: turns.flatMap((turn) =>
          turn.toolCalls.map((toolCall) => ({
            name: toolCall.name,
            component: "code" as const,
            toolName: toolCall.name,
            toolArguments: toolCall.arguments,
            input: turn.userMessage,
            output: turn.agentMessage,
          })),
        ),
        failureMode:
          trajectory.failureModes[0] ??
          (stopReason === "agent_error" ? "agent_error" : "none"),
        metadata: {
          conversationGoal: policy.goal,
          trajectory,
          stopReason,
        },
      },
    });
    scoredTrajectory = await scoreLlmJudgedMetrics({
      metrics: scoredTrajectory,
      judgeClient: this.llmJudgeClient,
      example: {
        id: trace.id,
        input: request.scenarioDescription,
        goldenOutput: policy.goal,
      },
      goldenOutput: policy.goal,
      agentOutput: turns.map((turn) => turn.agentMessage).join("\n"),
      transcript: conversationHistory,
      trace: {
        finalOutput: turns.at(-1)?.agentMessage ?? "",
        expectedOutput: policy.goal,
        metadata: {
          conversationGoal: policy.goal,
          trajectory,
          stopReason,
        },
      },
    });
    scoredTrajectory = scoredTrajectory.filter(
      (metric) =>
        metric.detail !== "No execution evidence supplied" &&
        metric.detail !== "Metric requires LLM judge execution",
    );

    const trajectoryMetrics = [
      ...toTrajectoryMetrics(scoredTrajectory),
      {
        metric: "conversation_trajectory_score",
        score: trajectory.score,
        passed: trajectory.score >= 0.5,
        detail:
          trajectory.failureModes.length > 0
            ? `failure modes: ${trajectory.failureModes.join(", ")}`
            : `stopped: ${stopReason}`,
      },
    ];

    const avgScore =
      turns.length === 0
        ? 0
        : turns.reduce((sum, turn) => sum + turn.judgeScore, 0) / turns.length;
    const trajectoryAvg =
      trajectoryMetrics.length === 0
        ? avgScore
        : trajectoryMetrics.reduce((sum, metric) => sum + metric.score, 0) /
          trajectoryMetrics.length;
    const passed =
      turns.length > 0 &&
      trajectory.failureModes.length === 0 &&
      (stopReason === "goal_satisfied" ||
        stopReason === "user_done" ||
        trajectoryAvg >= 0.5);
    const verdict = {
      passed,
      score: trajectoryAvg,
      summary: passed
        ? `Simulation passed (${stopReason}) across ${turns.length} turns (score ${trajectoryAvg.toFixed(2)})`
        : `Simulation failed (${stopReason}) across ${turns.length} turns (score ${trajectoryAvg.toFixed(2)})`,
    };

    await this.completeTrace.execute({
      traceId: trace.id,
      apiKey: request.apiKey,
      output: {
        verdict,
        stopReason,
        trajectory,
        turns: turns.map((turn) => ({
          turnIndex: turn.turnIndex,
          judgeScore: turn.judgeScore,
          judgePassed: turn.judgePassed,
          goalProgress: turn.goalProgress,
        })),
        trajectoryMetrics,
      },
      metadata: {
        simulationVerdict: passed ? "pass" : "fail",
        simulationScore: String(trajectoryAvg),
        simulationStopReason: stopReason,
      },
    });

    return {
      traceId: trace.id,
      turns,
      stopReason,
      verdict,
      trajectoryMetrics,
    };
  }
}
