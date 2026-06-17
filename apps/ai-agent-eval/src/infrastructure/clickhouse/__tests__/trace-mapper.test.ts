import { describe, expect, it } from "vitest";
import type { Trace } from "../../../domain/trace";
import {
  normalizeTraceForClickHouse,
  traceToSummaryRow,
} from "../trace-mapper";

describe("trace mapper", () => {
  it("fills missing token usage when mapping legacy traces", () => {
    const legacy = {
      id: "trace-1",
      projectId: "demo",
      conversationId: "conv-1",
      agentVersion: "1",
      modelName: "gpt-5-mini",
      input: "hi",
      output: "hello",
      steps: [],
      status: "completed",
      error: null,
      totalLatencyMs: 10,
      metadata: {},
      apiKey: "local-dev",
      startedAt: new Date("2026-06-17T10:00:00.000Z"),
      endedAt: new Date("2026-06-17T10:00:01.000Z"),
    } as unknown as Trace;

    const row = traceToSummaryRow(legacy);
    expect(row.PromptTokens).toBe(0);
    expect(row.CompletionTokens).toBe(0);
    expect(row.TotalTokens).toBe(0);
  });

  it("defaults missing apiKey to local-dev", () => {
    const normalized = normalizeTraceForClickHouse({
      id: "trace-2",
      projectId: "demo",
      conversationId: "conv-2",
      agentVersion: "1",
      modelName: "gpt-5-mini",
      input: null,
      output: null,
      steps: [],
      status: "completed",
      error: null,
      totalLatencyMs: 0,
      totalTokenUsage: {
        promptTokens: 1,
        completionTokens: 2,
        totalTokens: 3,
      },
      metadata: {},
      apiKey: "",
      startedAt: new Date("2026-06-17T10:00:00.000Z"),
      endedAt: null,
    } as unknown as Trace);

    expect(normalized.apiKey).toBe("local-dev");
  });
});
