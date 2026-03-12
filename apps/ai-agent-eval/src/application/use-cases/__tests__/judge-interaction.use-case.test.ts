import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import type postgres from "postgres";
import { JudgeInteractionUseCase } from "../judge-interaction.use-case";
import type {
  LLMJudgeClient,
  JudgeResponse,
} from "../judge-interaction.use-case";

import type { InteractionId } from "../../../domain/interaction";

describe("JudgeInteractionUseCase", () => {
  const interactionId = "00000000-0000-0000-0000-000000000001" as InteractionId;

  let sqlMock: ((
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>) & { json: (value: unknown) => postgres.JSONValue };

  beforeEach(() => {
    sqlMock = Object.assign(
      vi.fn(async () => {
        return [
          {
            id: interactionId,
            task_type: "code_help",
            env: "prod",
            app: "test-app",
            agent_name: "agent",
            agent_version: "v1",
            model_name: "azure/gpt-5.2-chat",
            model_version: null,
            payload: {
              user_message: "Add 2 numbers",
              assistant_message: "Use x + y",
            },
            created_at: new Date("2025-01-01T00:00:00Z"),
          },
        ];
      }) as unknown as postgres.Sql,
      {
        json: (value: unknown) => value as postgres.JSONValue,
      },
    ) as typeof sqlMock;
  });

  it("inserts one eval row per metric from judge response", async () => {
    const judgeResponse: JudgeResponse = {
      model: "stub-model",
      overallConfidence: 0.9,
      metrics: [
        {
          metricName: "correctness",
          score: 0.8,
          label: "pass",
          reason: "looks correct",
          details: { foo: "bar" },
        },
      ],
    };

    const judgeClient: LLMJudgeClient = {
      async judge() {
        return judgeResponse;
      },
    };

    const useCase = new JudgeInteractionUseCase(
      sqlMock as unknown as postgres.Sql,
      judgeClient,
    );

    const result = await useCase.execute({ interactionId });

    expect(result.interactionId).toBe(interactionId);
    expect(result.metrics).toHaveLength(1);
    expect(result.metrics[0]).toMatchObject({
      metric: "correctness",
      score: 0.8,
      passed: true,
    });

    const calls = (sqlMock as unknown as { mock: { calls: unknown[][] } }).mock
      .calls;
    const insertCall = calls.find(
      (c) => String(c[0]).indexOf("INSERT INTO interaction_evals") !== -1,
    );
    expect(insertCall).toBeTruthy();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });
});
