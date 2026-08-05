import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { SimulationRunner } from "../simulation-runner";
import type {
  AddStepUseCase,
  CompleteTraceUseCase,
  CreateTraceUseCase,
} from "../../index";
import type { AgentExecutorPort } from "../../../domain/ports/agent-executor.port";
import type { LLMJudgeClient } from "../../use-cases/judge-interaction.use-case";
import * as userSimulator from "../user-simulator";
import * as stepJudge from "../step-judge";

describe("SimulationRunner", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stops early on goal_satisfied and returns trajectory metrics", async () => {
    const createTrace = {
      execute: vi.fn(async () => ({ id: "trace-1" })),
    } as unknown as CreateTraceUseCase;
    const addStep = {
      execute: vi.fn(async () => undefined),
    } as unknown as AddStepUseCase;
    const completeTrace = {
      execute: vi.fn(async () => undefined),
    } as unknown as CompleteTraceUseCase;
    const agentExecutor: AgentExecutorPort = {
      executeAgent: vi.fn(async (input) => ({
        output: `actionable migration steps for ${input}`,
      })),
    };
    const judgeClient: LLMJudgeClient = {
      judge: vi.fn(async () => ({
        model: "fake",
        overallConfidence: 0.9,
        metrics: [
          {
            metricName: "goal_completion",
            score: 0.95,
            label: "pass",
            reason: "goal done",
          },
          {
            metricName: "trajectory_quality",
            score: 0.9,
            label: "pass",
            reason: "coherent",
          },
        ],
      })),
    };

    vi.spyOn(userSimulator, "generateUserMessage").mockResolvedValue({
      message: "Please finish the migration plan.",
      done: false,
    });
    vi.spyOn(stepJudge, "judgeSimulationTurn").mockResolvedValue({
      score: 0.95,
      passed: true,
      detail: "goal nearly done",
      goalProgress: 0.95,
    });

    const runner = new SimulationRunner(
      createTrace,
      addStep,
      completeTrace,
      agentExecutor,
      judgeClient,
    );

    const result = await runner.run({
      projectId: "demo",
      apiKey: "local-dev",
      scenarioDescription: "Help migrate a database",
      criteria: [
        {
          id: "helpful",
          description: "Provides actionable migration steps",
        },
      ],
      target: { kind: "url", url: "https://agent.test/chat" },
      maxTurns: 5,
      policy: {
        persona: "backend engineer",
        goal: "get a migration checklist",
      },
      stopConditions: [
        { type: "goal_satisfied", minScore: 0.9, confirmTurns: 1 },
        { type: "max_turns" },
      ],
    });

    expect(result.stopReason).toBe("goal_satisfied");
    expect(result.turns).toHaveLength(1);
    expect(
      result.trajectoryMetrics.some((m) => m.metric === "goal_completion"),
    ).toBe(true);
    expect(
      result.trajectoryMetrics.some(
        (m) => m.metric === "conversation_trajectory_score",
      ),
    ).toBe(true);
    expect(completeTrace.execute).toHaveBeenCalled();
  });
});
