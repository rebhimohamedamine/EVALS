"use client";

import { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Layers, Search, X } from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@/lib/utils";
import type { DashboardSpan, DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";
import { SpanRow, ROW_GRID_COLUMNS, ROW_HEIGHT_PX } from "./SpanRow";
import { TimelineBar, UnattributedBar, buildSegmentLabel } from "./TimelineBar";
import { getDisplaySpanKind, getDisplaySpanLabel, getSpanKindStyle, type SpanKind } from "./span-kind";
import {
  buildSpanTree,
  computeBarSegment,
  computeUnattributedGaps,
  flattenVisibleRows,
  formatSpanDuration,
  sortSiblings,
  type DisplayNode,
  type SortMode,
} from "./tree-model";

export type TreeSelection =
  | { kind: "session" }
  | { kind: "trace"; traceId: string }
  | { kind: "span"; traceId: string; spanId: string }
  | { kind: "group"; traceId: string; groupId: string; items: DashboardSpan[] };

export function selectionKey(selection: TreeSelection | null): string | null {
  if (!selection) return null;
  if (selection.kind === "session") return "session";
  if (selection.kind === "trace") return `trace:${selection.traceId}`;
  if (selection.kind === "group") return `group:${selection.traceId}:${selection.groupId}`;
  return `span:${selection.traceId}:${selection.spanId}`;
}

type NavRow =
  | { id: string; type: "trace"; traceId: string }
  | {
      id: string;
      type: "node";
      traceId: string;
      node: DisplayNode;
      depth: number;
      hasChildren: boolean;
      traceOriginMs: number;
    }
  | { id: string; type: "unattributed"; traceId: string; durationMs: number; segments: Array<{ leftPct: number; widthPct: number }> };

function nodeHasError(node: DisplayNode): boolean {
  if (node.kind === "group") return node.items.some((item) => item.status === "error");
  if (node.span.status === "error") return true;
  return node.children.some(nodeHasError);
}

function matchesSearch(node: DisplayNode, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return true;
  const label = node.kind === "group" ? node.label : getDisplaySpanLabel(node.span);
  if (label.toLowerCase().includes(normalized)) return true;
  if (node.kind === "span") return node.children.some((child) => matchesSearch(child, normalized));
  return false;
}

function matchesType(node: DisplayNode, type: SpanKind | "all"): boolean {
  if (type === "all") return true;
  if (node.kind === "group") return type === "group";
  if (getDisplaySpanKind(node.span) === type) return true;
  return node.children.some((child) => matchesType(child, type));
}

export function SpanTreePane({
  sessionId,
  traces,
  traceDetailsByTraceId,
  activeTraceId,
  selection,
  onSelect,
}: {
  sessionId: string;
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  activeTraceId: string;
  selection: TreeSelection | null;
  onSelect: (selection: TreeSelection) => void;
}) {
  const [typeFilter, setTypeFilter] = useState<SpanKind | "all">("all");
  const [sortMode, setSortMode] = useState<SortMode>("timeline");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hideUnder5ms, setHideUnder5ms] = useState(false);
  const [collapsedTraceIds, setCollapsedTraceIds] = useState<Set<string>>(() => {
    return new Set(traces.filter((trace) => trace.traceId !== activeTraceId).map((trace) => trace.traceId));
  });
  const [collapsedSpanIds, setCollapsedSpanIds] = useState<Set<string>>(new Set());

  const scrollParentRef = useRef<HTMLDivElement>(null);
  const rowElementRefs = useRef(new Map<string, HTMLButtonElement>());

  const sessionDurationMs = traces.reduce((sum, trace) => sum + trace.durationMs, 0);
  const activeTraceDurationMs = traces.find((trace) => trace.traceId === activeTraceId)?.durationMs ?? 0;

  function toggleTraceCollapsed(traceId: string) {
    setCollapsedTraceIds((current) => {
      const next = new Set(current);
      if (next.has(traceId)) next.delete(traceId);
      else next.add(traceId);
      return next;
    });
  }

  function toggleSpanCollapsed(id: string) {
    setCollapsedSpanIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const navRows = useMemo<NavRow[]>(() => {
    const rows: NavRow[] = [];

    for (const trace of traces) {
      rows.push({ id: `trace:${trace.traceId}`, type: "trace", traceId: trace.traceId });
      if (collapsedTraceIds.has(trace.traceId)) continue;

      const detail = traceDetailsByTraceId[trace.traceId] ?? null;
      const spans: DashboardSpan[] = detail?.spans ?? [];
      const traceOriginMs = spans.length > 0 ? Math.min(...spans.map((span) => span.startTimeUs / 1000)) : 0;
      let tree = buildSpanTree(spans);
      tree = tree.filter((node) => matchesSearch(node, query) && matchesType(node, typeFilter));
      tree = sortSiblings(tree, sortMode);

      if (hideUnder5ms) {
        tree = filterOutTiny(tree);
      }

      const flat = flattenVisibleRows(tree, collapsedSpanIds);
      for (const row of flat) {
        rows.push({
          id: `node:${trace.traceId}:${row.node.id}`,
          type: "node",
          traceId: trace.traceId,
          node: row.node,
          depth: row.depth,
          hasChildren: row.hasChildren,
          traceOriginMs,
        });
      }

      const topLevelIntervals = tree
        .filter((node): node is Extract<DisplayNode, { kind: "span" }> => node.kind === "span")
        .map((node) => ({ startMs: node.span.startTimeUs / 1000, durationMs: node.span.durationMs }))
        .concat(
          tree
            .filter((node): node is Extract<DisplayNode, { kind: "group" }> => node.kind === "group")
            .map((node) => ({ startMs: node.startMs, durationMs: node.durationMs })),
        );

      if (detail && spans.length > 0) {
        const gaps = computeUnattributedGaps(traceOriginMs, trace.durationMs, topLevelIntervals);
        if (gaps.length > 0) {
          const totalGapMs = gaps.reduce((sum, gap) => sum + gap.durationMs, 0);
          const segments = gaps.map((gap) =>
            computeBarSegment(gap.startMs, gap.durationMs, traceOriginMs, trace.durationMs),
          );
          rows.push({
            id: `unattributed:${trace.traceId}`,
            type: "unattributed",
            traceId: trace.traceId,
            durationMs: totalGapMs,
            segments,
          });
        }
      }
    }

    return rows;
  }, [
    traces,
    traceDetailsByTraceId,
    collapsedTraceIds,
    collapsedSpanIds,
    query,
    typeFilter,
    sortMode,
    hideUnder5ms,
  ]);

  const selectableIndexes = useMemo(() => {
    return navRows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => row.type !== "unattributed")
      .map(({ index }) => index);
  }, [navRows]);

  const focusedIndex = useMemo(() => {
    const index = navRows.findIndex((row) => rowMatchesSelection(row, selection));
    return index >= 0 ? index : selectableIndexes[0] ?? 0;
  }, [navRows, selection, selectableIndexes]);

  const virtualizer = useVirtualizer({
    count: navRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 12,
  });

  function selectRow(row: NavRow) {
    if (row.type === "trace") {
      onSelect({ kind: "trace", traceId: row.traceId });
    } else if (row.type === "node") {
      if (row.node.kind === "group") {
        onSelect({ kind: "group", traceId: row.traceId, groupId: row.node.id, items: row.node.items });
      } else {
        onSelect({ kind: "span", traceId: row.traceId, spanId: row.node.span.spanId });
      }
    }
  }

  function focusRowAt(index: number) {
    const row = navRows[index];
    if (!row) return;
    const el = rowElementRefs.current.get(row.id);
    el?.focus();
  }

  function moveSelection(delta: 1 | -1) {
    const currentPos = selectableIndexes.indexOf(focusedIndex);
    const nextPos = Math.min(Math.max(currentPos + delta, 0), selectableIndexes.length - 1);
    const nextIndex = selectableIndexes[nextPos];
    if (nextIndex === undefined) return;
    virtualizer.scrollToIndex(nextIndex, { align: "auto" });
    selectRow(navRows[nextIndex]);
    requestAnimationFrame(() => focusRowAt(nextIndex));
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveSelection(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      const first = selectableIndexes[0];
      if (first !== undefined) {
        virtualizer.scrollToIndex(first, { align: "auto" });
        selectRow(navRows[first]);
        requestAnimationFrame(() => focusRowAt(first));
      }
    } else if (event.key === "End") {
      event.preventDefault();
      const last = selectableIndexes[selectableIndexes.length - 1];
      if (last !== undefined) {
        virtualizer.scrollToIndex(last, { align: "auto" });
        selectRow(navRows[last]);
        requestAnimationFrame(() => focusRowAt(last));
      }
    } else if (event.key === "ArrowRight") {
      const row = navRows[focusedIndex];
      if (row?.type === "trace") {
        if (collapsedTraceIds.has(row.traceId)) toggleTraceCollapsed(row.traceId);
      } else if (row?.type === "node" && row.hasChildren && collapsedSpanIds.has(row.node.id)) {
        toggleSpanCollapsed(row.node.id);
      }
    } else if (event.key === "ArrowLeft") {
      const row = navRows[focusedIndex];
      if (row?.type === "trace") {
        if (!collapsedTraceIds.has(row.traceId)) toggleTraceCollapsed(row.traceId);
      } else if (row?.type === "node" && row.hasChildren && !collapsedSpanIds.has(row.node.id)) {
        toggleSpanCollapsed(row.node.id);
      }
    }
  }

  const traceAxisTicks = useMemo(() => {
    const steps = 4;
    return Array.from({ length: steps + 1 }, (_, i) => activeTraceDurationMs * (i / steps));
  }, [activeTraceDurationMs]);

  const sessionDurationLabel = formatSpanDuration(sessionDurationMs);

  return (
    <div className="flex min-h-0 flex-1 flex-col" style={{ borderRight: "1px solid var(--line)" }}>
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 px-4 pb-2.5 pt-3.5" style={{ paddingLeft: 24 }}>
        <div className="flex items-center gap-2">
          <span className="text-[15px] font-semibold">Spans</span>
          <span
            className="rounded-full px-1.5 py-px font-mono text-[12px]"
            style={{ background: "var(--mono)", color: "var(--muted)" }}
          >
            {navRows.filter((row) => row.type === "node").length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <label className="relative">
            <select
              aria-label="Filter by span type"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value as SpanKind | "all")}
              className="h-[30px] appearance-none rounded-lg border bg-[var(--card)] pl-2.5 pr-6 text-[12.5px]"
              style={{ borderColor: "var(--line2)", color: "var(--text)" }}
            >
              <option value="all">Type: All</option>
              <option value="llm">Type: LLM</option>
              <option value="tool">Type: Tool</option>
              <option value="retriever">Type: Datasource</option>
              <option value="message">Type: Message</option>
              <option value="usage">Type: Usage</option>
              <option value="group">Type: Context</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-1.5 top-2 h-3.5 w-3.5"
              style={{ color: "var(--muted)" }}
            />
          </label>

          <label className="relative">
            <select
              aria-label="Sort spans"
              value={sortMode}
              onChange={(event) => setSortMode(event.target.value as SortMode)}
              className="h-[30px] appearance-none rounded-lg border bg-[var(--card)] pl-2.5 pr-6 text-[12.5px]"
              style={{ borderColor: "var(--line2)", color: "var(--text)" }}
            >
              <option value="timeline">Sort: Timeline</option>
              <option value="duration">Sort: Duration</option>
              <option value="name">Sort: Name</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-1.5 top-2 h-3.5 w-3.5"
              style={{ color: "var(--muted)" }}
            />
          </label>

          <label className="flex h-[30px] items-center gap-1.5 rounded-lg border px-2 text-[11.5px]" style={{ borderColor: "var(--line2)", color: "var(--muted)" }}>
            <input
              type="checkbox"
              checked={hideUnder5ms}
              onChange={(event) => setHideUnder5ms(event.target.checked)}
              className="h-3 w-3"
            />
            Hide &lt;5 ms
          </label>

          {searchOpen ? (
            <div className="flex h-[30px] items-center gap-1.5 rounded-lg border px-2" style={{ borderColor: "var(--line2)" }}>
              <Search className="h-3.5 w-3.5" style={{ color: "var(--muted)" }} />
              <input
                autoFocus
                aria-label="Search spans"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search spans"
                className="w-32 bg-transparent text-[12.5px] outline-none"
              />
              <button
                type="button"
                aria-label="Close search"
                onClick={() => {
                  setQuery("");
                  setSearchOpen(false);
                }}
              >
                <X className="h-3.5 w-3.5" style={{ color: "var(--muted)" }} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label="Search spans"
              onClick={() => setSearchOpen(true)}
              className="flex h-[30px] w-[30px] items-center justify-center rounded-lg border"
              style={{ borderColor: "var(--line2)", color: "var(--muted)" }}
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Axis header */}
      <div
        className="grid items-center font-mono text-[10.5px]"
        style={{
          gridTemplateColumns: ROW_GRID_COLUMNS,
          height: 26,
          borderTop: "1px solid var(--line)",
          borderBottom: "1px solid var(--line)",
          background: "var(--bg)",
          color: "var(--muted)",
          paddingRight: 12,
        }}
      >
        <span
          className="font-sans text-[11px] font-semibold uppercase tracking-wider"
          style={{ paddingLeft: 24 }}
        >
          Span
        </span>
        <div className="flex justify-between">
          {traceAxisTicks.map((tickMs, index) => (
            <span key={index}>{formatSpanDuration(tickMs)}</span>
          ))}
        </div>
        <span className="text-right">Time</span>
      </div>

      {/* Session row */}
      <div
        className="flex items-center gap-2.5"
        style={{ padding: "10px 12px 10px 24px", borderBottom: "1px solid var(--line)" }}
      >
        <span
          className="flex h-6 w-6 items-center justify-center rounded-[6px]"
          style={{ background: "var(--mono)", color: "var(--muted)" }}
          aria-hidden="true"
        >
          <Layers className="h-3.5 w-3.5" />
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted)" }}>
          Session
        </span>
        <span className="truncate font-mono text-[12.5px]" title={sessionId}>
          {sessionId}
        </span>
        <span className="ml-auto text-[12px]" style={{ color: "var(--muted)" }}>
          {traces.length} {traces.length === 1 ? "trace" : "traces"} · {sessionDurationLabel}
        </span>
      </div>

      {/* Virtualized rows */}
      <div
        ref={scrollParentRef}
        role="group"
        aria-label="Span tree"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        className="min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-width:thin]"
      >
        {navRows.length === 0 ? (
          <div className="p-6 text-center text-[13px]" style={{ color: "var(--muted)" }}>
            No spans match these filters.
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const row = navRows[virtualRow.index];
              return (
                <div
                  key={row.id}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: virtualRow.size,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {renderNavRow({
                    row,
                    trace: traces.find((t) => t.traceId === row.traceId)!,
                    isSelected: rowMatchesSelection(row, selection),
                    isTraceCollapsed: row.type === "trace" && collapsedTraceIds.has(row.traceId),
                    isSpanCollapsed: row.type === "node" && collapsedSpanIds.has(row.node.id),
                    tabIndex: virtualRow.index === focusedIndex ? 0 : -1,
                    rowRef: (el) => {
                      if (el) rowElementRefs.current.set(row.id, el);
                      else rowElementRefs.current.delete(row.id);
                    },
                    onToggleTrace: () => toggleTraceCollapsed(row.traceId),
                    onToggleSpan: () => row.type === "node" && toggleSpanCollapsed(row.node.id),
                    onSelect: () => selectRow(row),
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function rowMatchesSelection(row: NavRow, selection: TreeSelection | null): boolean {
  if (!selection) return false;
  if (row.type === "trace") return selection.kind === "trace" && selection.traceId === row.traceId;
  if (row.type === "node") {
    if (row.node.kind === "group") return selection.kind === "group" && selection.groupId === row.node.id;
    return selection.kind === "span" && selection.spanId === row.node.span.spanId;
  }
  return false;
}

function filterOutTiny(nodes: DisplayNode[]): DisplayNode[] {
  return nodes
    .filter((node) => {
      const durationMs = node.kind === "group" ? node.durationMs : node.span.durationMs;
      return durationMs >= 5 || (node.kind === "span" && node.children.length > 0);
    })
    .map((node) =>
      node.kind === "span" ? { ...node, children: filterOutTiny(node.children) as typeof node.children } : node,
    );
}

function renderNavRow(params: {
  row: NavRow;
  trace: ObservabilityTrace;
  isSelected: boolean;
  isTraceCollapsed: boolean;
  isSpanCollapsed: boolean;
  tabIndex: number;
  rowRef: (el: HTMLButtonElement | null) => void;
  onToggleTrace: () => void;
  onToggleSpan: () => void;
  onSelect: () => void;
}) {
  const { row, trace, isSelected, isTraceCollapsed, isSpanCollapsed, tabIndex, rowRef, onToggleTrace, onToggleSpan, onSelect } = params;

  if (row.type === "trace") {
    return (
      <button
        ref={rowRef}
        type="button"
        aria-pressed={isSelected}
        aria-expanded={!isTraceCollapsed}
        tabIndex={tabIndex}
        onClick={onSelect}
        className="grid w-full items-center border-0 pr-3 text-left font-[inherit] text-[color:inherit] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        style={{
          gridTemplateColumns: ROW_GRID_COLUMNS,
          height: ROW_HEIGHT_PX,
          borderBottom: "1px solid var(--line)",
          background: isSelected ? "var(--sel)" : !isTraceCollapsed ? "var(--bg)" : "transparent",
          boxShadow: isSelected ? "inset 3px 0 0 var(--accent)" : "none",
        }}
      >
        <div className="flex items-center gap-2" style={{ paddingLeft: 24 }}>
          <span
            onClick={(event) => {
              event.stopPropagation();
              onToggleTrace();
            }}
            aria-hidden="true"
          >
            <ChevronRight
              className={cn("h-3 w-3 transition-transform", !isTraceCollapsed && "rotate-90")}
              style={{ color: "var(--muted)" }}
            />
          </span>
          <span className="text-[13.5px] font-semibold">{trace.model ? `Trace · ${trace.model}` : "Trace"}</span>
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: trace.status === "ok" ? "#2fa36b" : "#c62828" }}
            aria-hidden="true"
          />
          <span className="sr-only">{trace.status === "ok" ? "status ok" : "status error"}</span>
        </div>
        {/* A trace row stands for the whole trace; its bar is a plain full
            track rather than a position within some other timeline. */}
        <TimelineBar leftPct={0} widthPct={100} color="var(--muted)" muted label={`${formatSpanDuration(trace.durationMs)} total`} />
        <span className="text-right font-mono text-[12px]" style={{ color: "var(--muted)" }}>
          {formatSpanDuration(trace.durationMs)}
        </span>
      </button>
    );
  }

  if (row.type === "unattributed") {
    return (
      <div
        className="grid items-center pr-3"
        style={{ gridTemplateColumns: ROW_GRID_COLUMNS, height: ROW_HEIGHT_PX, borderBottom: "1px solid var(--line)" }}
      >
        <div className="flex items-center gap-2" style={{ paddingLeft: 56 }}>
          <span
            className="h-6 w-6 rounded-[6px] border border-dashed"
            style={{ borderColor: "var(--line2)" }}
            aria-hidden="true"
          />
          <span className="text-[13px] italic" style={{ color: "var(--muted)" }}>
            Unattributed time
          </span>
        </div>
        <UnattributedBar segments={row.segments} />
        <span className="text-right font-mono text-[12px]" style={{ color: "var(--muted)" }}>
          {formatSpanDuration(row.durationMs)}
        </span>
      </div>
    );
  }

  const { node, depth, hasChildren, traceOriginMs } = row;

  if (node.kind === "group") {
    const seg = computeBarSegment(node.startMs, node.durationMs, traceOriginMs, trace.durationMs);
    return (
      <SpanRow
        ref={rowRef}
        id={row.id}
        depth={depth}
        hasChildren={false}
        isCollapsed={false}
        isSelected={isSelected}
        isError={node.items.some((item) => item.status === "error")}
        kind="group"
        name={`${node.label} · ${node.items.length} steps`}
        leftPct={seg.leftPct}
        widthPct={seg.widthPct}
        barColor={getSpanKindStyle("group").color}
        durationText={formatSpanDuration(node.durationMs)}
        barTooltip={buildSegmentLabel(node.startMs - traceOriginMs, node.durationMs, trace.durationMs)}
        onToggleCollapse={onToggleSpan}
        onSelect={onSelect}
        tabIndex={tabIndex}
      />
    );
  }

  const span = node.span;
  const kind = getDisplaySpanKind(span);
  const spanStartMs = span.startTimeUs / 1000;
  const seg = computeBarSegment(spanStartMs, span.durationMs, traceOriginMs, trace.durationMs);
  const secondary = kind === "llm" ? span.attributes["llm.model_name"] ?? span.attributes.model : undefined;

  return (
    <SpanRow
      ref={rowRef}
      id={row.id}
      depth={depth}
      hasChildren={hasChildren}
      isCollapsed={isSpanCollapsed}
      isSelected={isSelected}
      isError={span.status === "error"}
      kind={kind}
      name={getDisplaySpanLabel(span)}
      secondaryText={secondary}
      leftPct={seg.leftPct}
      widthPct={seg.widthPct}
      barColor={getSpanKindStyle(kind).color}
      durationText={formatSpanDuration(span.durationMs)}
      barTooltip={buildSegmentLabel(spanStartMs - traceOriginMs, span.durationMs, trace.durationMs)}
      onToggleCollapse={onToggleSpan}
      onSelect={onSelect}
      tabIndex={tabIndex}
    />
  );
}
