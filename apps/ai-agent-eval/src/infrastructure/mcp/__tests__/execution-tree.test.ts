import { describe, expect, it } from "vitest";
import { newStepId, newTraceId, type TraceStep } from "../../../domain/trace";
import { buildExecutionTree } from "../execution-tree";

const traceId = newTraceId();

function step(overrides: Partial<TraceStep> & Pick<TraceStep, "name">): TraceStep {
  return {
    id: newStepId(),
    traceId,
    parentId: null,
    sequence: 0,
    type: "custom",
    input: null,
    output: null,
    error: null,
    latencyMs: 0,
    tokenUsage: null,
    metadata: {},
    artifacts: [],
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("buildExecutionTree", () => {
  it("nests steps by parentId and sorts siblings by sequence", () => {
    const agent = step({ name: "Agent", sequence: 0, latencyMs: 812 });
    const planner = step({
      name: "Planner",
      parentId: agent.id,
      sequence: 0,
      latencyMs: 140,
    });
    const finalAnswer = step({
      name: "Final Answer",
      parentId: agent.id,
      sequence: 1,
      latencyMs: 60,
    });
    const prompt = step({
      name: "Prompt",
      parentId: planner.id,
      sequence: 0,
      latencyMs: 12,
    });

    const roots = buildExecutionTree([finalAnswer, agent, prompt, planner]);

    expect(roots).toHaveLength(1);
    expect(roots[0]?.name).toBe("Agent");
    expect(roots[0]?.children.map((child) => child.name)).toEqual([
      "Planner",
      "Final Answer",
    ]);
    expect(roots[0]?.children[0]?.children.map((child) => child.name)).toEqual([
      "Prompt",
    ]);
  });

  it("computes self-latency as latency minus children's latency", () => {
    const parent = step({ name: "SQL Generator", latencyMs: 410 });
    const child = step({
      name: "SQL Execution",
      parentId: parent.id,
      latencyMs: 28,
    });

    const [root] = buildExecutionTree([parent, child]);

    expect(root?.selfLatencyMs).toBe(410 - 28);
    expect(root?.children[0]?.selfLatencyMs).toBe(28);
  });

  it("marks a step with an error as status \"error\" and ok otherwise", () => {
    const ok = step({ name: "Retrieval", error: null });
    const failing = step({ name: "SQL Execution", error: "syntax error" });

    const roots = buildExecutionTree([ok, failing]);

    expect(roots.find((node) => node.name === "Retrieval")?.status).toBe("ok");
    expect(roots.find((node) => node.name === "SQL Execution")?.status).toBe(
      "error",
    );
  });

  it("returns an empty tree for no steps", () => {
    expect(buildExecutionTree([])).toEqual([]);
  });

  it("supports multiple top-level roots", () => {
    const first = step({ name: "First" });
    const second = step({ name: "Second" });

    const roots = buildExecutionTree([first, second]);

    expect(roots.map((node) => node.name)).toEqual(["First", "Second"]);
  });
});
