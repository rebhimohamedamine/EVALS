import { describe, expect, it } from "vitest";

import { layoutPathGraph, nodesForPath } from "@/lib/agent-graph/path-flow";
import type { AgentGraphModel } from "@/lib/agent-graph/types";

const model: AgentGraphModel = {
  spanCount: 6,
  traceCount: 10,
  insight: {
    summary: "",
    dominantPath: ["agent:Agent", "llm:LLM", "tool:runQuery"],
    pathShare: 0.8,
    hotspotLabel: null,
    hotspotErrorRate: 0,
    traceCount: 10,
    hiddenEdgeCount: 0,
    uniquePathCount: 2,
    avgSteps: 3,
    failureRate: 0,
    commonPaths: [
      {
        id: "agent:Agent>llm:LLM>tool:runQuery",
        nodeIds: ["agent:Agent", "llm:LLM", "tool:runQuery"],
        labels: ["Agent", "LLM", "runQuery"],
        count: 8,
        share: 0.8,
        errorCount: 0,
      },
    ],
    diversity: [],
  },
  nodes: [
    {
      id: "agent:Agent",
      kind: "agent",
      label: "Agent",
      count: 10,
      errorCount: 0,
      retryCount: 0,
      totalDurationMs: 10,
      sampleSpanIds: [],
      sampleTraceIds: [],
    },
    {
      id: "llm:LLM",
      kind: "llm",
      label: "LLM",
      count: 10,
      errorCount: 0,
      retryCount: 0,
      totalDurationMs: 40,
      sampleSpanIds: [],
      sampleTraceIds: [],
    },
    {
      id: "tool:runQuery",
      kind: "tool",
      label: "runQuery",
      count: 8,
      errorCount: 0,
      retryCount: 0,
      totalDurationMs: 20,
      sampleSpanIds: [],
      sampleTraceIds: [],
    },
    {
      id: "tool:search",
      kind: "tool",
      label: "search",
      count: 2,
      errorCount: 0,
      retryCount: 0,
      totalDurationMs: 8,
      sampleSpanIds: [],
      sampleTraceIds: [],
    },
  ],
  edges: [
    { id: "a", source: "agent:Agent", target: "llm:LLM", weight: 10, errorCount: 0 },
    { id: "b", source: "llm:LLM", target: "tool:runQuery", weight: 8, errorCount: 0 },
    { id: "c", source: "llm:LLM", target: "tool:search", weight: 2, errorCount: 0 },
  ],
};

describe("path flow", () => {
  it("layouts every hop and bolds the dominant path", () => {
    const pathNodes = nodesForPath(model, null);
    const graph = layoutPathGraph(model);

    expect(pathNodes.map((node) => node.label)).toEqual(["Agent", "LLM", "runQuery"]);
    expect(graph.nodes.map((item) => item.node.label).sort()).toEqual(["Agent", "LLM", "runQuery", "search"]);
    expect(graph.edges).toHaveLength(3);
    const dominant = graph.edges.filter((edge) => edge.onPath);
    const rare = graph.edges.filter((edge) => !edge.onPath);
    expect(dominant.every((edge) => edge.width > rare[0]!.width)).toBe(true);
    expect(graph.edges.map((edge) => edge.label).sort()).toEqual(["100%", "20%", "80%"]);
  });

  it("pins columns to the dominant path even when shortcuts exist", () => {
    const withShortcut: AgentGraphModel = {
      ...model,
      insight: {
        ...model.insight,
        dominantPath: ["agent:Agent", "llm:LLM", "tool:todowrite", "tool:getSchema", "tool:runQuery"],
        commonPaths: [
          {
            id: "p",
            nodeIds: ["agent:Agent", "llm:LLM", "tool:todowrite", "tool:getSchema", "tool:runQuery"],
            labels: ["Agent", "LLM", "todowrite", "getSchema", "runQuery"],
            count: 8,
            share: 0.8,
            errorCount: 0,
          },
        ],
      },
      nodes: [
        ...model.nodes,
        {
          id: "tool:todowrite",
          kind: "tool",
          label: "todowrite",
          count: 8,
          errorCount: 0,
          retryCount: 0,
          totalDurationMs: 4,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
        {
          id: "tool:getSchema",
          kind: "tool",
          label: "getSchema",
          count: 8,
          errorCount: 0,
          retryCount: 0,
          totalDurationMs: 12,
          sampleSpanIds: [],
          sampleTraceIds: [],
        },
      ],
      edges: [
        { id: "a", source: "agent:Agent", target: "llm:LLM", weight: 10, errorCount: 0 },
        { id: "b", source: "llm:LLM", target: "tool:todowrite", weight: 8, errorCount: 0 },
        { id: "c", source: "tool:todowrite", target: "tool:getSchema", weight: 8, errorCount: 0 },
        { id: "d", source: "tool:getSchema", target: "tool:runQuery", weight: 8, errorCount: 0 },
        { id: "shortcut", source: "llm:LLM", target: "tool:getSchema", weight: 8, errorCount: 0 },
      ],
    };

    const graph = layoutPathGraph(withShortcut);
    const xs = ["agent:Agent", "llm:LLM", "tool:todowrite", "tool:getSchema", "tool:runQuery"].map(
      (id) => graph.nodes.find((item) => item.node.id === id)?.x ?? -1,
    );
    expect(xs[0]).toBeLessThan(xs[1] ?? 0);
    expect(xs[1]).toBeLessThan(xs[2] ?? 0);
    expect(xs[2]).toBeLessThan(xs[3] ?? 0);
    expect(xs[3]).toBeLessThan(xs[4] ?? 0);
    expect(
      graph.edges.find((edge) => edge.source === "tool:todowrite" && edge.target === "tool:getSchema")?.onPath,
    ).toBe(true);
    expect(graph.edges.find((edge) => edge.id === "shortcut")?.onPath).toBe(false);
  });
});
