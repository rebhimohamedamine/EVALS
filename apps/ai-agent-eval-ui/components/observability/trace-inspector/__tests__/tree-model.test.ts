import { describe, expect, it } from "vitest";
import type { DashboardSpan } from "@/types/observability";
import {
  buildSpanTree,
  computeBarSegment,
  computeUnattributedGaps,
  flattenVisibleRows,
  formatSpanDuration,
  isContextBookkeepingSpan,
  MIN_BAR_WIDTH_PCT,
  parseSuggestionMarkers,
  sortSiblings,
  type DisplayNode,
} from "../tree-model";

function span(partial: Partial<DashboardSpan> & Pick<DashboardSpan, "spanId" | "operationName">): DashboardSpan {
  return {
    parentSpanId: null,
    startTimeUs: 0,
    durationMs: 0,
    status: "ok",
    attributes: {},
    events: [],
    ...partial,
  };
}

describe("formatSpanDuration", () => {
  it("floors a sub-millisecond positive duration up to 1 ms, never 0 ms", () => {
    expect(formatSpanDuration(0.001)).toBe("1 ms");
    expect(formatSpanDuration(0.4)).toBe("1 ms");
  });

  it("formats zero or invalid durations as 0 ms", () => {
    expect(formatSpanDuration(0)).toBe("0 ms");
    expect(formatSpanDuration(-5)).toBe("0 ms");
    expect(formatSpanDuration(NaN)).toBe("0 ms");
  });

  it("rounds sub-second durations to whole milliseconds", () => {
    expect(formatSpanDuration(764)).toBe("764 ms");
    expect(formatSpanDuration(999.6)).toBe("1000 ms");
  });

  it("formats durations at or above one second in seconds with two decimals", () => {
    expect(formatSpanDuration(1000)).toBe("1.00 s");
    expect(formatSpanDuration(25500)).toBe("25.50 s");
  });
});

describe("computeBarSegment", () => {
  it("positions a segment proportionally within the track", () => {
    const seg = computeBarSegment(12_000, 764, 0, 52_190);
    expect(seg.leftPct).toBeCloseTo((12_000 / 52_190) * 100, 5);
    expect(seg.widthPct).toBeCloseTo((764 / 52_190) * 100, 5);
  });

  it("floors width at the minimum so a 1ms span stays visible", () => {
    const seg = computeBarSegment(0, 1, 0, 52_190);
    expect(seg.widthPct).toBeCloseTo(MIN_BAR_WIDTH_PCT, 5);
  });

  it("never lets left + width exceed 100%, even for a span flush with the trace end", () => {
    const seg = computeBarSegment(52_189, 1, 0, 52_190);
    expect(seg.leftPct + seg.widthPct).toBeLessThanOrEqual(100 + 1e-9);
    expect(seg.widthPct).toBeGreaterThanOrEqual(MIN_BAR_WIDTH_PCT - 1e-9);
  });

  it("falls back to a zero-left minimum bar when the trace has no duration", () => {
    const seg = computeBarSegment(0, 0, 0, 0);
    expect(seg).toEqual({ leftPct: 0, widthPct: MIN_BAR_WIDTH_PCT });
  });
});

describe("isContextBookkeepingSpan", () => {
  it("matches the exact bookkeeping set named in the spec", () => {
    expect(isContextBookkeepingSpan(span({ spanId: "1", operationName: "query" }))).toBe(true);
    expect(isContextBookkeepingSpan(span({ spanId: "2", operationName: "datasources" }))).toBe(true);
    expect(isContextBookkeepingSpan(span({ spanId: "3", operationName: "tools" }))).toBe(true);
    expect(isContextBookkeepingSpan(span({ spanId: "4", operationName: "system_prompt" }))).toBe(true);
    expect(
      isContextBookkeepingSpan(
        span({ spanId: "5", operationName: "messages", attributes: { direction: "in" } }),
      ),
    ).toBe(true);
  });

  it("keeps the assistant response and usage accounting out of the group", () => {
    expect(
      isContextBookkeepingSpan(
        span({ spanId: "6", operationName: "messages", attributes: { direction: "out" } }),
      ),
    ).toBe(false);
    expect(isContextBookkeepingSpan(span({ spanId: "7", operationName: "usage" }))).toBe(false);
  });

  it("does not match an unrelated tool or llm call", () => {
    expect(isContextBookkeepingSpan(span({ spanId: "8", operationName: "tool.getSchema" }))).toBe(false);
    expect(isContextBookkeepingSpan(span({ spanId: "9", operationName: "llm.completion" }))).toBe(false);
  });
});

describe("buildSpanTree", () => {
  it("nests a tool call under the LLM span that triggered it via parentSpanId, not start order", () => {
    const spans: DashboardSpan[] = [
      span({ spanId: "root", operationName: "trace-root", parentSpanId: null }),
      // getSchema is recorded AFTER the LLM span finishes (later start time)
      // but belongs under it per parentSpanId — the tree must follow that,
      // not the chronological order.
      span({ spanId: "llm", operationName: "llm.final", parentSpanId: "root", startTimeUs: 0 }),
      span({ spanId: "schema", operationName: "tool.getSchema", parentSpanId: "llm", startTimeUs: 1_000_000 }),
    ];

    const tree = buildSpanTree(spans);
    expect(tree).toHaveLength(1);
    const llmNode = tree[0];
    expect(llmNode.kind).toBe("span");
    if (llmNode.kind !== "span") throw new Error("expected span node");
    expect(llmNode.span.spanId).toBe("llm");
    expect(llmNode.children).toHaveLength(1);
    const child = llmNode.children[0];
    expect(child.kind).toBe("span");
    if (child.kind !== "span") throw new Error("expected span node");
    expect(child.span.spanId).toBe("schema");
    expect(child.depth).toBe(1);
  });

  it("promotes an orphaned parentSpanId to top level instead of dropping it", () => {
    const spans: DashboardSpan[] = [
      span({ spanId: "root", operationName: "trace-root", parentSpanId: null }),
      span({ spanId: "orphan", operationName: "tool.x", parentSpanId: "missing-parent" }),
    ];

    const tree = buildSpanTree(spans);
    expect(tree).toHaveLength(1);
    expect(tree[0].kind === "span" && tree[0].span.spanId).toBe("orphan");
  });

  it("groups sibling bookkeeping spans into one Context node with summed duration", () => {
    const spans: DashboardSpan[] = [
      span({ spanId: "root", operationName: "trace-root", parentSpanId: null }),
      span({ spanId: "q", operationName: "query", parentSpanId: "root", durationMs: 1 }),
      span({ spanId: "ds", operationName: "datasources", parentSpanId: "root", durationMs: 1 }),
      span({
        spanId: "msg-in",
        operationName: "messages",
        parentSpanId: "root",
        attributes: { direction: "in" },
        durationMs: 1,
      }),
      span({ spanId: "tools", operationName: "tools", parentSpanId: "root", durationMs: 110 }),
      span({ spanId: "sys", operationName: "system_prompt", parentSpanId: "root", durationMs: 1 }),
      span({ spanId: "llm", operationName: "llm.final", parentSpanId: "root", durationMs: 25_500 }),
    ];

    const tree = buildSpanTree(spans);
    const group = tree.find((node) => node.kind === "group");
    expect(group).toBeDefined();
    if (!group || group.kind !== "group") throw new Error("expected group node");
    expect(group.items).toHaveLength(5);
    expect(group.durationMs).toBe(114);
    expect(tree.some((node) => node.kind === "span" && node.span.spanId === "llm")).toBe(true);
  });

  it("does not group a single bookkeeping span on its own", () => {
    const spans: DashboardSpan[] = [
      span({ spanId: "root", operationName: "trace-root", parentSpanId: null }),
      span({ spanId: "q", operationName: "query", parentSpanId: "root" }),
      span({ spanId: "llm", operationName: "llm.final", parentSpanId: "root" }),
    ];

    const tree = buildSpanTree(spans);
    expect(tree.every((node) => node.kind === "span")).toBe(true);
  });
});

describe("sortSiblings", () => {
  const nodes: DisplayNode[] = [
    { kind: "span", id: "a", depth: 0, children: [], span: span({ spanId: "a", operationName: "a", startTimeUs: 2000, durationMs: 5 }) },
    { kind: "span", id: "b", depth: 0, children: [], span: span({ spanId: "b", operationName: "b", startTimeUs: 1000, durationMs: 50 }) },
    { kind: "span", id: "c", depth: 0, children: [], span: span({ spanId: "c", operationName: "c", startTimeUs: 3000, durationMs: 1 }) },
  ];

  it("sorts by timeline (start time) ascending", () => {
    const sorted = sortSiblings(nodes, "timeline");
    expect(sorted.map((n) => n.id)).toEqual(["b", "a", "c"]);
  });

  it("sorts by duration descending", () => {
    const sorted = sortSiblings(nodes, "duration");
    expect(sorted.map((n) => n.id)).toEqual(["b", "a", "c"]);
  });

  it("sorts by name ascending", () => {
    const sorted = sortSiblings(nodes, "name");
    expect(sorted.map((n) => n.id)).toEqual(["a", "b", "c"]);
  });
});

describe("flattenVisibleRows", () => {
  it("includes children of an expanded node and excludes children of a collapsed one", () => {
    const parent: DisplayNode = {
      kind: "span",
      id: "parent",
      depth: 0,
      span: span({ spanId: "parent", operationName: "llm.final" }),
      children: [
        { kind: "span", id: "child", depth: 1, children: [], span: span({ spanId: "child", operationName: "tool.getSchema" }) },
      ],
    };

    const expanded = flattenVisibleRows([parent], new Set());
    expect(expanded.map((row) => row.node.id)).toEqual(["parent", "child"]);

    const collapsed = flattenVisibleRows([parent], new Set(["parent"]));
    expect(collapsed.map((row) => row.node.id)).toEqual(["parent"]);
    expect(collapsed[0].hasChildren).toBe(true);
  });
});

describe("computeUnattributedGaps", () => {
  it("returns the trailing gap when top-level spans don't cover the whole trace", () => {
    const gaps = computeUnattributedGaps(0, 52_190, [
      { startMs: 0, durationMs: 114 },
      { startMs: 114, durationMs: 25_500 },
      { startMs: 25_614, durationMs: 3_020 },
      { startMs: 28_634, durationMs: 1 },
    ]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].startMs).toBeCloseTo(28_635, 5);
    expect(gaps[0].durationMs).toBeCloseTo(52_190 - 28_635, 5);
  });

  it("merges overlapping or adjacent intervals before finding gaps", () => {
    const gaps = computeUnattributedGaps(0, 100, [
      { startMs: 0, durationMs: 50 },
      { startMs: 40, durationMs: 60 },
    ]);
    expect(gaps).toEqual([]);
  });

  it("finds a leading gap when the first span starts after the trace start", () => {
    const gaps = computeUnattributedGaps(0, 100, [{ startMs: 20, durationMs: 80 }]);
    expect(gaps).toEqual([{ startMs: 0, durationMs: 20 }]);
  });

  it("returns no gaps when there are no top-level spans to compare against", () => {
    expect(computeUnattributedGaps(0, 100, [])).toEqual([]);
  });

  it("returns no gaps for a trace with no measurable duration", () => {
    expect(computeUnattributedGaps(0, 0, [{ startMs: 0, durationMs: 0 }])).toEqual([]);
  });
});

describe("parseSuggestionMarkers", () => {
  it("extracts one suggestion marker and strips it from the body", () => {
    const { body, suggestions } = parseSuggestionMarkers(
      "Here is the answer.\n\n{{suggestion: Show me more}}",
    );
    expect(body).toBe("Here is the answer.");
    expect(suggestions).toEqual(["Show me more"]);
  });

  it("extracts multiple suggestion markers in order", () => {
    const { body, suggestions } = parseSuggestionMarkers(
      "Answer. {{suggestion: First}} middle {{suggestion: Second}}",
    );
    expect(body).not.toMatch(/\{\{/);
    expect(suggestions).toEqual(["First", "Second"]);
  });

  it("leaves text without markers untouched", () => {
    const { body, suggestions } = parseSuggestionMarkers("No markers here.");
    expect(body).toBe("No markers here.");
    expect(suggestions).toEqual([]);
  });

  it("never leaves the raw {{...}} syntax visible in the body", () => {
    const { body } = parseSuggestionMarkers("Text {{suggestion: a}} and {{suggestion: b}} end");
    expect(body.includes("{{")).toBe(false);
    expect(body.includes("}}")).toBe(false);
  });
});
