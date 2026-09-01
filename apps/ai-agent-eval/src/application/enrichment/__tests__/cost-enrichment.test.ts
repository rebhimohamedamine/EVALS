import { describe, expect, it } from "vitest";
import { createTrace, addStepToTrace, completeTrace } from "../../../domain/trace";
import {
  computeTraceCostUsd,
  enrichTraceWithCost,
  readTraceCostUsd,
} from "../cost-enrichment";

describe("cost enrichment", () => {
  it("computes trace cost from llm step token usage", () => {
    let trace = createTrace({
      projectId: "demo",
      agentVersion: "1.0.0",
      modelName: "gpt-5-mini",
      input: "hello",
      apiKey: "trace-key",
    });
    trace = addStepToTrace(trace, {
      type: "llm_call",
      name: "gpt-5-mini",
      input: "hello",
      output: "world",
      latencyMs: 100,
      tokenUsage: {
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
      },
      startedAt: new Date(),
      endedAt: new Date(),
    });
    trace = completeTrace(trace, { output: "world" });

    const costUsd = computeTraceCostUsd(trace);
    expect(costUsd).toBeCloseTo(0.000125, 8);

    const enriched = enrichTraceWithCost(trace);
    expect(readTraceCostUsd(enriched)).toBe(costUsd);
  });
});
