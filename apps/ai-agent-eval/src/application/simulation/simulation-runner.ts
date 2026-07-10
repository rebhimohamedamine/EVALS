import type { AgentExecutorPort } from "../../domain/ports/agent-executor.port";
import type {
  CreateTraceUseCase,
  AddStepUseCase,
  CompleteTraceUseCase,
} from "../index";
import { generateUserMessage } from "./user-simulator";
import { judgeSimulationTurn } from "./step-judge";
import type {
  SimulationRunRequest,
  SimulationRunResult,
  SimulationTurn,
} from "./simulation.types";

function extractToolCalls(agentMessage: string): Array<{ name: string; arguments?: unknown }> {
  const toolMatch = agentMessage.match(/tool[_\s-]?call[:\s]+([a-zA-Z0-9_\-]+)/i);
  if (toolMatch?.[1]) {
    return [{ name: toolMatch[1], arguments: {} }];
  }
  if (/search|query|lookup|fetch/i.test(agentMessage)) {
    return [{ name: "lookup", arguments: { query: agentMessage.slice(0, 80) } }];
  }
  return [];
}

export class SimulationRunner {
  constructor(
    private readonly createTrace: CreateTraceUseCase,
    private readonly addStep: AddStepUseCase,
    private readonly completeTrace: CompleteTraceUseCase,
    private readonly agentExecutor: AgentExecutorPort,
  ) {}

  async run(request: SimulationRunRequest): Promise<SimulationRunResult> {
    const maxTurns = Math.max(1, Math.min(request.maxTurns, 20));
    const targetRef =
      request.target.kind === "url"
        ? request.target.url
        : request.target.connectorId;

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
      },
      metadata: {
        source: "simulation",
        maxTurns: String(maxTurns),
      },
    });

    const turns: SimulationTurn[] = [];
    const conversationHistory: Array<{ role: "user" | "assistant"; content: string }> = [];

    for (let turnIndex = 0; turnIndex < maxTurns; turnIndex += 1) {
      const userMessage = await generateUserMessage({
        scenarioDescription: request.scenarioDescription,
        criteria: request.criteria,
        turnIndex,
        maxTurns,
        conversationHistory,
      });

      const agentResponse = await this.agentExecutor.executeAgent(
        userMessage,
        JSON.stringify({
          scenario: request.scenarioDescription,
          criteria: request.criteria,
          history: conversationHistory,
        }),
        targetRef,
      );

      const agentMessage = agentResponse.output;
      conversationHistory.push({ role: "user", content: userMessage });
      conversationHistory.push({ role: "assistant", content: agentMessage });

      const now = new Date();
      await this.addStep.execute({
        traceId: trace.id,
        apiKey: request.apiKey,
        type: "llm_call",
        name: `simulation-turn-${turnIndex + 1}`,
        input: userMessage,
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
        userMessage,
        agentMessage,
      });

      turns.push({
        turnIndex,
        userMessage,
        agentMessage,
        toolCalls,
        judgeScore: judge.score,
        judgePassed: judge.passed,
        judgeDetail: judge.detail,
      });
    }

    const avgScore =
      turns.length === 0
        ? 0
        : turns.reduce((sum, turn) => sum + turn.judgeScore, 0) / turns.length;
    const passed = turns.every((turn) => turn.judgePassed) && avgScore >= 0.5;
    const verdict = {
      passed,
      score: avgScore,
      summary: passed
        ? `Simulation passed across ${turns.length} turns (avg score ${avgScore.toFixed(2)})`
        : `Simulation failed across ${turns.length} turns (avg score ${avgScore.toFixed(2)})`,
    };

    await this.completeTrace.execute({
      traceId: trace.id,
      apiKey: request.apiKey,
      output: {
        verdict,
        turns: turns.map((turn) => ({
          turnIndex: turn.turnIndex,
          judgeScore: turn.judgeScore,
          judgePassed: turn.judgePassed,
        })),
      },
      metadata: {
        simulationVerdict: passed ? "pass" : "fail",
        simulationScore: String(avgScore),
      },
    });

    return {
      traceId: trace.id,
      turns,
      verdict,
    };
  }
}
