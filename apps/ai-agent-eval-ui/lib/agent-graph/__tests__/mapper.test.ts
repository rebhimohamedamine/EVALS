import { describe, expect, it } from "vitest";

import {
  buildAgentMap,
  classifySpanForMap,
  simplifyAgentMap,
} from "@/lib/agent-graph/mapper";
import type { DashboardSpan, DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

function span(partial: Partial<DashboardSpan> & Pick<DashboardSpan, "spanId" | "operationName">): DashboardSpan {
  return {
    parentSpanId: null,
    startTimeUs: 0,
    durationMs: 10,
    status: "ok",
    attributes: {},
    events: [],
    ...partial,
  };
}

function trace(partial?: Partial<ObservabilityTrace>): ObservabilityTrace {
  return {
    traceId: "trace-1",
    streamId: "default",
    sessionId: "session-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    input: { role: "user", prompt: "hi", context: "" },
    output: "ok",
    agentDecision: null,
    toolErrorRate: null,
    toolSelectionQuality: null,
    spanCount: 3,
    durationMs: 100,
    model: "gpt-4o",
    status: "ok",
    totalTokens: 10,
    toolCalls: ["getSchema", "runQuery"],
    ...partial,
  };
}

describe("classifySpanForMap", () => {
  it("keeps tools and collapses llm/agent labels", () => {
    expect(
      classifySpanForMap(
        span({
          spanId: "a",
          operationName: "agent.run",
          attributes: { "agent.id": "qwery-core" },
        }),
      ),
    ).toEqual({ kind: "agent", label: "Agent" });

    expect(
      classifySpanForMap(
        span({
          spanId: "b",
          operationName: "llm.call",
          attributes: { "llm.model_name": "gpt-4o" },
        }),
      ),
    ).toEqual({ kind: "llm", label: "LLM" });

    expect(classifySpanForMap(span({ spanId: "c", operationName: "tool.getSchema" }))).toEqual({
      kind: "tool",
      label: "getSchema",
    });
  });

  it("drops registry/noise spans", () => {
    expect(classifySpanForMap(span({ spanId: "n1", operationName: "tools" }))).toBeNull();
    expect(classifySpanForMap(span({ spanId: "n2", operationName: "datasources" }))).toBeNull();
    expect(classifySpanForMap(span({ spanId: "n3", operationName: "system_prompt" }))).toBeNull();
  });
});

describe("buildAgentMap", () => {
  it("builds a habit map with insight and common tool path", () => {
    const detail = (traceId: string, errored = false): DashboardTraceDetail => ({
      traceId,
      spanCount: 4,
      rootOperation: "agent",
      spans: [
        span({
          spanId: `${traceId}-root`,
          operationName: "agent.run",
          startTimeUs: 0,
          attributes: { "openinference.span.kind": "agent" },
        }),
        span({
          spanId: `${traceId}-llm`,
          parentSpanId: `${traceId}-root`,
          operationName: "llm.call",
          startTimeUs: 1,
          attributes: { "llm.model_name": "gpt-4o", "openinference.span.kind": "llm" },
        }),
        span({
          spanId: `${traceId}-schema`,
          parentSpanId: `${traceId}-root`,
          operationName: "tool.getSchema",
          startTimeUs: 2,
        }),
        span({
          spanId: `${traceId}-sql`,
          parentSpanId: `${traceId}-root`,
          operationName: "tool.runQuery",
          startTimeUs: 3,
          status: errored ? "error" : "ok",
        }),
      ],
    });

    const map = buildAgentMap(
      [trace({ traceId: "t1" }), trace({ traceId: "t2" }), trace({ traceId: "t3", status: "error" })],
      {
        t1: detail("t1"),
        t2: detail("t2"),
        t3: detail("t3", true),
      },
    );

    expect(map.nodes.some((node) => node.id === "tool:getSchema")).toBe(true);
    expect(map.nodes.some((node) => node.id === "tool:runQuery")).toBe(true);
    expect(map.nodes.find((node) => node.id === "llm:LLM")?.label).toBe("LLM");
    expect(map.insight.summary).toContain("follow:");
    expect(map.insight.summary).toMatch(/getSchema|runQuery|LLM|Agent/);
    expect(map.insight.hotspotLabel).toBe("runQuery");
  });

  it("falls back to toolCalls when detail missing", () => {
    const map = buildAgentMap([trace()], {});
    expect(map.nodes.some((node) => node.id === "tool:getSchema")).toBe(true);
    expect(map.nodes.some((node) => node.id === "tool:runQuery")).toBe(true);
  });
});

describe("simplifyAgentMap", () => {
  it("hides rare edges under the share threshold", () => {
    const simplified = simplifyAgentMap(
      [
        {
          id: "user:User",
          kind: "user",
          label: "User",
          count: 100,
          errorCount: 0,
          totalDurationMs: 0,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
        {
          id: "agent:Agent",
          kind: "agent",
          label: "Agent",
          count: 100,
          errorCount: 0,
          totalDurationMs: 0,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
        {
          id: "tool:rare",
          kind: "tool",
          label: "rare",
          count: 1,
          errorCount: 0,
          totalDurationMs: 1,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
      ],
      [
        {
          id: "user:User->agent:Agent",
          source: "user:User",
          target: "agent:Agent",
          weight: 100,
          errorCount: 0,
        },
        {
          id: "agent:Agent->tool:rare",
          source: "agent:Agent",
          target: "tool:rare",
          weight: 1,
          errorCount: 0,
        },
      ],
      100,
    );

    expect(simplified.hiddenEdgeCount).toBe(1);
    expect(simplified.edges).toHaveLength(1);
  });
});
