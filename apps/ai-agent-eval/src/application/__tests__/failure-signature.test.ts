import { describe, expect, it } from "vitest";
import { newStepId, newTraceId, type Trace } from "../../domain/trace";
import {
  buildFailureSignature,
  clusterFailures,
  findSimilarFailures,
  signaturesMatch,
} from "../evi/failure-signature";

function makeFailedTrace(toolName: string, error: string): Trace {
  const traceId = newTraceId();
  return {
    id: traceId,
    projectId: "proj-1",
    conversationId: `conv-${toolName}`,
    agentVersion: "1.0.0",
    modelName: "gpt-test",
    input: { prompt: "x" },
    output: null,
    steps: [
      {
        id: newStepId(),
        traceId,
        parentId: null,
        sequence: 1,
        type: "tool_call",
        name: toolName,
        input: {},
        output: null,
        error,
        latencyMs: 20,
        tokenUsage: null,
        metadata: { "tool.name": toolName },
        artifacts: [],
        startedAt: new Date("2026-01-01T00:00:00.000Z"),
        endedAt: new Date("2026-01-01T00:00:00.020Z"),
      },
    ],
    status: "failed",
    error,
    totalLatencyMs: 20,
    totalTokenUsage: { promptTokens: 1, completionTokens: 0, totalTokens: 1 },
    metadata: {},
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: new Date("2026-01-01T00:00:00.020Z"),
    apiKey: "key",
  };
}

describe("failure-signature", () => {
  it("matches similar tool failures and clusters them", () => {
    const a = makeFailedTrace("search_orders", "Invalid customer_id 123");
    const b = makeFailedTrace("search_orders", "Invalid customer_id 999");
    const c = makeFailedTrace("get_user", "not found");

    const seed = buildFailureSignature(a, {
      failureMode: "tool.invalid_args_or_error",
    });
    expect(signaturesMatch(seed, buildFailureSignature(b))).toBe(true);

    const matches = findSimilarFailures({
      seed,
      candidates: [a, b, c],
      excludeTraceId: a.id,
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.traceId).toBe(b.id);

    const clusters = clusterFailures({ traces: [a, b, c], minClusterSize: 2 });
    expect(clusters.length).toBeGreaterThanOrEqual(1);
    expect(clusters[0]?.count).toBe(2);
  });
});
