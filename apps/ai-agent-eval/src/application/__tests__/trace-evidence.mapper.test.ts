import { describe, expect, it } from "vitest";
import { newStepId, newTraceId } from "../../domain/trace";
import { traceToEvalEvidence } from "../trace-evidence.mapper";

describe("traceToEvalEvidence", () => {
  it("maps trace steps into eval evidence", () => {
    const traceId = newTraceId();
    const evidence = traceToEvalEvidence({
      id: traceId,
      projectId: "demo",
      conversationId: "conv-1",
      agentVersion: "1.0.0",
      modelName: "gpt-test",
      input: { prompt: "hello" },
      output: "world",
      steps: [
        {
          id: newStepId(),
          traceId,
          parentId: null,
          sequence: 1,
          type: "llm_call",
          name: "assistant",
          input: "hello",
          output: "world",
          error: null,
          latencyMs: 120,
          tokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
          metadata: {},
          artifacts: [],
          startedAt: new Date("2026-01-01T00:00:00.000Z"),
          endedAt: new Date("2026-01-01T00:00:01.000Z"),
        },
      ],
      status: "completed",
      error: null,
      totalLatencyMs: 120,
      totalTokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      metadata: {},
      startedAt: new Date("2026-01-01T00:00:00.000Z"),
      endedAt: new Date("2026-01-01T00:00:01.000Z"),
      apiKey: "trace-key",
    });

    expect(evidence.traceId).toBe(traceId);
    expect(evidence.finalOutput).toBe("world");
    expect(evidence.spans).toHaveLength(1);
    expect(evidence.metadata?.user_message).toBeTruthy();
  });
});
