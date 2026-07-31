import { describe, expect, it } from "vitest";

import { toFlowElements } from "@/lib/agent-graph/layout";
import type { AgentGraphModel } from "@/lib/agent-graph/types";

describe("toFlowElements", () => {
  it("layouts nodes and labels edges as percents", () => {
    const model: AgentGraphModel = {
      spanCount: 3,
      traceCount: 10,
      insight: {
        summary: "80% of runs follow: Agent → LLM",
        dominantPath: ["user:User", "agent:Agent", "llm:LLM"],
        pathShare: 0.8,
        hotspotLabel: null,
        hotspotErrorRate: 0,
        traceCount: 10,
        hiddenEdgeCount: 0,
      },
      nodes: [
        {
          id: "user:User",
          kind: "user",
          label: "User",
          count: 10,
          errorCount: 0,
          totalDurationMs: 0,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
        {
          id: "agent:Agent",
          kind: "agent",
          label: "Agent",
          count: 10,
          errorCount: 0,
          totalDurationMs: 40,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
        {
          id: "llm:LLM",
          kind: "llm",
          label: "LLM",
          count: 8,
          errorCount: 2,
          totalDurationMs: 80,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
      ],
      edges: [
        {
          id: "user:User->agent:Agent",
          source: "user:User",
          target: "agent:Agent",
          weight: 10,
          errorCount: 0,
        },
        {
          id: "agent:Agent->llm:LLM",
          source: "agent:Agent",
          target: "llm:LLM",
          weight: 8,
          errorCount: 2,
        },
      ],
    };

    const { nodes, edges } = toFlowElements(model);

    expect(nodes).toHaveLength(3);
    expect(nodes.every((node) => Number.isFinite(node.position.x))).toBe(true);
    expect(edges[0]?.label).toBe("100%");
    expect(edges[1]?.label).toBe("80%");
    expect(edges[1]?.style?.stroke).toBe("#dc2626");
    expect(edges[1]?.style?.opacity).toBe(1);
  });
});
