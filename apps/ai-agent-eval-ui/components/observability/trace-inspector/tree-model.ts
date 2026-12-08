import type { DashboardSpan } from "@/types/observability";

// ─── Duration formatting ───────────────────────────────────────────────────────

export function formatSpanDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "0 ms";
  }
  if (durationMs < 1) {
    return "1 ms";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)} ms`;
  }
  return `${(durationMs / 1000).toFixed(2)} s`;
}

// ─── Timeline bar math ─────────────────────────────────────────────────────────

export const MIN_BAR_WIDTH_PCT = 0.8;

export type BarSegment = { leftPct: number; widthPct: number };

/**
 * Position and width of a span's segment within its trace's timeline track,
 * as percentages of the track width. `originMs`/`totalMs` describe the trace's
 * own start and duration. Width is floored at MIN_BAR_WIDTH_PCT so a 1ms span
 * stays visible and clickable.
 */
export function computeBarSegment(
  startMs: number,
  durationMs: number,
  originMs: number,
  totalMs: number,
): BarSegment {
  if (!Number.isFinite(totalMs) || totalMs <= 0) {
    return { leftPct: 0, widthPct: MIN_BAR_WIDTH_PCT };
  }

  const rawLeftPct = ((startMs - originMs) / totalMs) * 100;
  const leftPct = Math.min(Math.max(rawLeftPct, 0), 100 - MIN_BAR_WIDTH_PCT);
  const rawWidthPct = Math.max((durationMs / totalMs) * 100, MIN_BAR_WIDTH_PCT);
  const widthPct = Math.min(rawWidthPct, 100 - leftPct);
  return { leftPct, widthPct };
}

// ─── Context-group bookkeeping rule ────────────────────────────────────────────

/**
 * The trivial setup spans every trace carries, which add noise but no
 * decision-making of their own. Matched by exact operationName (and, for
 * "messages", direction) rather than reusing the broader `isCondensableSpan`
 * heuristic — this list is deliberately the literal set the design calls out.
 */
export function isContextBookkeepingSpan(span: DashboardSpan): boolean {
  switch (span.operationName) {
    case "query":
    case "datasources":
    case "tools":
    case "system_prompt":
      return true;
    case "messages":
      return span.attributes.direction === "in";
    default:
      return false;
  }
}

// ─── Span tree ──────────────────────────────────────────────────────────────────

export type SpanNode = {
  kind: "span";
  id: string;
  span: DashboardSpan;
  depth: number;
  children: DisplayNode[];
};

export type GroupNode = {
  kind: "group";
  id: string;
  depth: number;
  label: string;
  startMs: number;
  durationMs: number;
  items: DashboardSpan[];
};

export type DisplayNode = SpanNode | GroupNode;

/**
 * Builds the span tree from `parentSpanId`, never from start-time order.
 * One span in the list may be a synthetic "trace root" (parentSpanId === null);
 * it is not rendered as its own row — its direct children become the
 * top-level rows, matching how the trace row itself already represents it.
 * Orphans (a parentSpanId that matches no known span) are also promoted to
 * top level defensively, rather than silently dropped.
 */
export function buildSpanTree(spans: readonly DashboardSpan[]): DisplayNode[] {
  const byId = new Map(spans.map((span) => [span.spanId, span] as const));
  const rootSpan = spans.find((span) => span.parentSpanId === null) ?? null;

  const childrenByParent = new Map<string | null, DashboardSpan[]>();
  for (const span of spans) {
    if (rootSpan && span.spanId === rootSpan.spanId) continue;
    const parentKey =
      span.parentSpanId !== null && byId.has(span.parentSpanId) ? span.parentSpanId : null;
    const siblings = childrenByParent.get(parentKey) ?? [];
    siblings.push(span);
    childrenByParent.set(parentKey, siblings);
  }

  function toNode(span: DashboardSpan, depth: number): SpanNode {
    const childSpans = childrenByParent.get(span.spanId) ?? [];
    return {
      kind: "span",
      id: span.spanId,
      span,
      depth,
      children: childSpans.map((child) => toNode(child, depth + 1)),
    };
  }

  // Children of the trace root are top-level; orphans (parentSpanId pointing
  // nowhere known) were bucketed under the null key and are promoted to top
  // level too, rather than silently dropped.
  const topLevelSpans = [
    ...(rootSpan ? childrenByParent.get(rootSpan.spanId) ?? [] : []),
    ...(childrenByParent.get(null) ?? []),
  ];
  return applyContextGrouping(topLevelSpans.map((span) => toNode(span, 0)));
}

/**
 * Collapses sibling bookkeeping spans at each level into one "Context" group
 * node. Only applied where two or more qualify, so a single trivial span
 * never gets wrapped on its own.
 */
function applyContextGrouping(nodes: SpanNode[]): DisplayNode[] {
  const bookkeeping = nodes.filter((node) => isContextBookkeepingSpan(node.span));
  const rest = nodes.filter((node) => !isContextBookkeepingSpan(node.span));

  const withGroupedChildren: DisplayNode[] = rest.map((node) => ({
    ...node,
    children: applyContextGrouping(node.children.filter(isSpanNode)),
  }));

  if (bookkeeping.length < 2) {
    return [...bookkeeping, ...withGroupedChildren];
  }

  const items = bookkeeping.map((node) => node.span);
  const startMs = Math.min(...items.map((span) => span.startTimeUs / 1000));
  const durationMs = items.reduce((sum, span) => sum + span.durationMs, 0);
  const group: GroupNode = {
    kind: "group",
    id: `context:${items.map((span) => span.spanId).join(",")}`,
    depth: bookkeeping[0].depth,
    label: "Context",
    startMs,
    durationMs,
    items,
  };

  return [group, ...withGroupedChildren];
}

function isSpanNode(node: DisplayNode): node is SpanNode {
  return node.kind === "span";
}

// ─── Sorting ────────────────────────────────────────────────────────────────────

export type SortMode = "timeline" | "duration" | "name";

function nodeStartMs(node: DisplayNode): number {
  return node.kind === "group" ? node.startMs : node.span.startTimeUs / 1000;
}

function nodeDurationMs(node: DisplayNode): number {
  return node.kind === "group" ? node.durationMs : node.span.durationMs;
}

function nodeName(node: DisplayNode): string {
  return node.kind === "group" ? node.label : node.span.operationName;
}

export function sortSiblings(nodes: readonly DisplayNode[], mode: SortMode): DisplayNode[] {
  const sorted = [...nodes].sort((left, right) => {
    if (mode === "duration") return nodeDurationMs(right) - nodeDurationMs(left);
    if (mode === "name") return nodeName(left).localeCompare(nodeName(right));
    return nodeStartMs(left) - nodeStartMs(right);
  });

  return sorted.map((node) =>
    node.kind === "span" ? { ...node, children: sortSiblings(node.children, mode) } : node,
  );
}

// ─── Flattening for virtualized rendering ──────────────────────────────────────

export type FlatRow = {
  node: DisplayNode;
  depth: number;
  hasChildren: boolean;
};

export function flattenVisibleRows(
  nodes: readonly DisplayNode[],
  collapsedIds: ReadonlySet<string>,
): FlatRow[] {
  const rows: FlatRow[] = [];

  function visit(node: DisplayNode) {
    const hasChildren = node.kind === "span" && node.children.length > 0;
    rows.push({ node, depth: node.depth, hasChildren });
    if (node.kind === "span" && hasChildren && !collapsedIds.has(node.id)) {
      for (const child of node.children) visit(child);
    }
  }

  for (const node of nodes) visit(node);
  return rows;
}

// ─── Unattributed time ──────────────────────────────────────────────────────────

export type TimeGap = { startMs: number; durationMs: number };

/**
 * Gaps between the trace's own [start, end) interval and the union of its
 * top-level children's intervals. Nested spans are contained within their
 * parent's interval, so only top-level coverage matters. Returns [] when
 * there is nothing to attribute a gap to (no children, or full coverage).
 */
export function computeUnattributedGaps(
  traceStartMs: number,
  traceDurationMs: number,
  topLevel: readonly { startMs: number; durationMs: number }[],
): TimeGap[] {
  if (!Number.isFinite(traceStartMs) || !Number.isFinite(traceDurationMs) || traceDurationMs <= 0) {
    return [];
  }
  if (topLevel.length === 0) {
    return [];
  }

  const intervals = topLevel
    .map((item) => ({ start: item.startMs, end: item.startMs + Math.max(item.durationMs, 0) }))
    .sort((left, right) => left.start - right.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }

  const traceEnd = traceStartMs + traceDurationMs;
  const gaps: TimeGap[] = [];
  let cursor = traceStartMs;
  for (const interval of merged) {
    if (interval.start > cursor) {
      gaps.push({ startMs: cursor, durationMs: interval.start - cursor });
    }
    cursor = Math.max(cursor, interval.end);
  }
  if (traceEnd > cursor) {
    gaps.push({ startMs: cursor, durationMs: traceEnd - cursor });
  }

  return gaps.filter((gap) => gap.durationMs > 0);
}

// ─── Suggestion markers ─────────────────────────────────────────────────────────

const SUGGESTION_PATTERN = /\{\{\s*suggestion\s*:\s*([^}]*?)\s*\}\}/gi;

/**
 * Strips `{{suggestion: ...}}` markers out of free-form assistant text and
 * returns them separately, so the raw template syntax never reaches the UI.
 */
export function parseSuggestionMarkers(text: string): { body: string; suggestions: string[] } {
  const suggestions: string[] = [];
  const body = text
    .replace(SUGGESTION_PATTERN, (_match, inner: string) => {
      const trimmed = inner.trim();
      if (trimmed.length > 0) suggestions.push(trimmed);
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .trim();

  return { body, suggestions };
}
