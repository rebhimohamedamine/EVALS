import { describe, expect, it } from "vitest";
import { newStepId, newTraceId, type Trace } from "../../domain/trace";
import {
  diagnoseTrace,
  formatDiagnosisMessage,
} from "../evi/diagnose-trace";

function makeTrace(overrides: Partial<Trace> = {}): Trace {
  const base: Trace = {
    id: newTraceId(),
    projectId: "proj-1",
    conversationId: "conv-1",
    agentVersion: "1.0.0",
    modelName: "gpt-test",
    input: { prompt: "lookup customer 42" },
    output: null,
    steps: [],
    status: "failed",
    error: "tool failed",
    totalLatencyMs: 900,
    totalTokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
    metadata: {},
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: new Date("2026-01-01T00:00:01.000Z"),
    apiKey: "key",
  };
  return { ...base, ...overrides };
}

describe("diagnoseTrace", () => {
  it("flags the failing tool span as confirmed evidence", () => {
    const traceId = newTraceId();
    const stepId = newStepId();
    const diagnosis = diagnoseTrace(
      makeTrace({
        id: traceId,
        steps: [
          {
            id: stepId,
            traceId,
            parentId: null,
            sequence: 1,
            type: "tool_call",
            name: "search_orders",
            input: { customerId: null },
            output: null,
            error: "Invalid customer_id",
            latencyMs: 40,
            tokenUsage: null,
            metadata: { "tool.name": "search_orders" },
            artifacts: [],
            startedAt: new Date("2026-01-01T00:00:00.000Z"),
            endedAt: new Date("2026-01-01T00:00:00.040Z"),
          },
        ],
      }),
    );

    expect(diagnosis.confidence).toBe("confirmed");
    expect(diagnosis.failure_mode).toBe("tool.invalid_args_or_error");
    expect(diagnosis.evidence.some((item) => item.kind === "span")).toBe(true);
    expect(formatDiagnosisMessage(diagnosis)).toContain("What happened");
  });

  it("reports success with unknowns when no failure signals exist", () => {
    const traceId = newTraceId();
    const diagnosis = diagnoseTrace(
      makeTrace({
        id: traceId,
        status: "completed",
        error: null,
        output: "ok",
        steps: [
          {
            id: newStepId(),
            traceId,
            parentId: null,
            sequence: 1,
            type: "llm_call",
            name: "assistant",
            input: "hi",
            output: "hello",
            error: null,
            latencyMs: 120,
            tokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
            metadata: {},
            artifacts: [],
            startedAt: new Date("2026-01-01T00:00:00.000Z"),
            endedAt: new Date("2026-01-01T00:00:00.120Z"),
          },
        ],
      }),
    );

    expect(diagnosis.failure_mode).toBe("none");
    expect(diagnosis.confidence).toBe("confirmed");
    expect(diagnosis.unknowns.length).toBeGreaterThan(0);
  });
});
