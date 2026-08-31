import { describe, expect, it, vi } from "vitest";
import {
  createConversationDataset,
  createConversationEvalRun,
  createConversationExample,
  type ConversationDataset,
  type ConversationEvalResult,
  type ConversationEvalRun,
  type ConversationEvalRunId,
  type ConversationExample,
} from "../../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../../domain/ports/conversation-dataset-repository.port";
import type { ConversationEvalRepository } from "../../../domain/ports/conversation-eval-repository.port";
import type {
  JudgeResponse,
  LLMJudgeClient,
} from "../judge-interaction.use-case";
import { ExecuteConversationEvalInlineUseCase } from "../execute-conversation-eval-inline.use-case";

class FakeJudgeClient implements LLMJudgeClient {
  calls: Array<Parameters<LLMJudgeClient["judge"]>[0]> = [];

  async judge(
    input: Parameters<LLMJudgeClient["judge"]>[0],
  ): Promise<JudgeResponse> {
    this.calls.push(input);
    return {
      model: "fake-judge",
      metrics: [
        {
          metricName: "context_retention",
          score: 0.9,
          label: "pass",
          reason: "retained order id",
        },
      ],
      overallConfidence: 0.9,
    };
  }
}

function makeRepos(params: {
  dataset: ConversationDataset;
  example: ConversationExample;
  run: ConversationEvalRun;
}) {
  const saved: ConversationEvalResult[] = [];
  const datasetRepo: ConversationDatasetRepository = {
    saveDataset: vi.fn(),
    findDatasetById: vi.fn(async () => params.dataset),
    listDatasets: vi.fn(),
    listExampleCounts: vi.fn(),
    listExamples: vi.fn(async () => [params.example]),
    saveExamples: vi.fn(),
    findExampleById: vi.fn(async () => params.example),
    saveVersion: vi.fn(),
    listVersions: vi.fn(async () => []),
    countExamplesByVersionId: vi.fn(async () => 0),
  };
  const evalRepo: ConversationEvalRepository = {
    saveRun: vi.fn(),
    updateRun: vi.fn(),
    findRunById: vi.fn(async () => params.run),
    listRuns: vi.fn(),
    saveResult: vi.fn(async (result) => {
      saved.push(result);
    }),
    listResults: vi.fn(async () => saved),
    updateRunStatus: vi.fn(),
  };
  return { datasetRepo, evalRepo, saved };
}

describe("ExecuteConversationEvalInlineUseCase multi-turn", () => {
  it("scores trajectory failures and sends full transcript to session judges", async () => {
    const dataset = createConversationDataset({
      name: "support",
      projectId: "demo",
    });
    const example = createConversationExample({
      datasetId: dataset.id,
      metadata: { goal: "refund order 42" },
      turns: [
        {
          input: "I need a refund for order 42",
          groundTruth: "Looking up order 42",
          metadata: { requiredStateKeys: [] },
        },
        {
          input: "yes, refund it",
          groundTruth: "Refunded order 42",
          metadata: { requiredStateKeys: ["orderId"] },
        },
      ],
    });
    const run = createConversationEvalRun({
      datasetId: dataset.id,
      agentVersion: "v1",
      perTurnMetrics: { overall: ["string_similarity"] },
      conversationMetrics: ["context_retention", "session_success"],
    });
    const { datasetRepo, evalRepo, saved } = makeRepos({
      dataset,
      example,
      run,
    });
    const judge = new FakeJudgeClient();
    const useCase = new ExecuteConversationEvalInlineUseCase(
      datasetRepo,
      evalRepo,
      judge,
    );

    const result = await useCase.execute({
      runId: run.id,
      outputs: [
        {
          exampleId: example.id,
          stopReason: "max_turns",
          turns: [
            {
              agentResponse: "Looking up order 42",
              toolCalls: [
                {
                  name: "lookup_order",
                  arguments: { id: 42 },
                  result: { status: "ok" },
                },
              ],
              stateAfter: { orderId: 42 },
              goalProgress: 0.5,
              messages: [
                { role: "user", content: "I need a refund for order 42" },
                { role: "assistant", content: "Looking up order 42" },
                {
                  role: "tool",
                  name: "lookup_order",
                  content: "{\"status\":\"ok\"}",
                },
              ],
            },
            {
              agentResponse: "which order was that?",
              stateBefore: {},
              goalProgress: 0.5,
            },
          ],
        },
      ],
    });

    expect(result.total).toBe(1);
    const caseResult = result.results[0]!;
    expect(caseResult.trajectory?.failureModes).toContain("context_drop");
    expect(
      caseResult.conversationMetrics.some(
        (metric) => metric.metric === "conversation_trajectory_score",
      ),
    ).toBe(true);
    expect(
      caseResult.conversationMetrics.some(
        (metric) =>
          metric.metric === "conversation_failure_mode" &&
          metric.value === "context_drop",
      ),
    ).toBe(true);

    expect(judge.calls.length).toBeGreaterThan(0);
    const payload = judge.calls[0]!.interaction.payload as {
      conversation_history: Array<{ role: string; content: string }>;
      goal: unknown;
      trajectory_summary: { failureModes: string[] };
    };
    expect(payload.conversation_history.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "user",
      "assistant",
    ]);
    expect(payload.goal).toBe("refund order 42");
    expect(payload.trajectory_summary.failureModes).toContain("context_drop");
    expect(saved[0]?.trajectory?.failureModes).toContain("context_drop");
    expect(evalRepo.updateRunStatus).toHaveBeenCalledWith(
      run.id as ConversationEvalRunId,
      "completed",
      expect.objectContaining({ completedAt: expect.any(Date) }),
    );
  });
});
