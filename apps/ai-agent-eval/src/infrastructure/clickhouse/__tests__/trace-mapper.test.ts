import { describe, expect, it } from "vitest";
import {
  normalizeTraceForClickHouse,
  summaryRowToTrace,
  traceToSummaryRow,
  type ClickHouseSummaryRow,
} from "../trace-mapper";
import type { Trace } from "../../../domain/trace";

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

  it("list stubs preserve tool_call steps from ToolCalls JSON", () => {
    const row: ClickHouseSummaryRow = {
      TraceId: "trace-tools",
      ApiKey: "local-dev",
      ConversationId: "conv",
      AgentVersion: "1",
      ModelName: "gpt-4o",
      Status: "completed",
      Input: "q",
      Output: "a",
      Error: null,
      TotalLatencyMs: 100,
      PromptTokens: 1,
      CompletionTokens: 2,
      TotalTokens: 3,
      SpanCount: 5,
      ToolCalls: JSON.stringify(["getSchema", "runQuery"]),
      Metadata: "{}",
      CostUsd: null,
      StartedAt: "2026-06-17 10:00:00.000",
      EndedAt: "2026-06-17 10:00:01.000",
    };

    const trace = summaryRowToTrace("qwery-core", row, []);
    const toolSteps = trace.steps.filter((step) => step.type === "tool_call");

    expect(toolSteps.map((step) => step.name)).toEqual(["getSchema", "runQuery"]);
    expect(trace.metadata["toolCalls"]).toEqual(["getSchema", "runQuery"]);
    expect(trace.steps).toHaveLength(4);
  });
});
