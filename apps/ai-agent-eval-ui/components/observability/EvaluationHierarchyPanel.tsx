"use client";

import { useEffect, useMemo, useState } from "react";

import { cn } from "@/lib/utils";

export type HierarchyNodeType = "session" | "trace" | "span" | "event";
export type HierarchyAccent = "session" | "trace" | "agent" | "tool" | "retriever" | "llm" | "event" | "default";

export type HierarchyNodePayload = {
  focus: "session" | "trace" | "span" | "event";
  traceId?: string;
  spanId?: string;
  eventKey?: string;
};

export type HierarchyNode = {
  id: string;
  type: HierarchyNodeType;
  label: string;
  subtitle?: string;
  metric?: string | null;
  accent?: HierarchyAccent;
  condensable?: boolean;
  searchableText?: string;
  payload: HierarchyNodePayload;
  children: HierarchyNode[];
};

type EvaluationHierarchyPanelProps = {
  tree: HierarchyNode[];
  selectedNodeId?: string | null;
  selectedTraceId?: string | null;
  selectedSpanId?: string | null;
  metricOptions?: string[];
  onSelectNode: (node: HierarchyNode) => void;
};

type FilteredNode = HierarchyNode & {
  children: FilteredNode[];
};

type NodeIconProps = {
  accent: HierarchyAccent;
  active: boolean;
};

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("h-3.5 w-3.5 text-gray-400 transition-transform duration-200", expanded ? "rotate-90" : "")}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="5.25" />
      <path d="M12.5 12.5L16.5 16.5" strokeLinecap="round" />
    </svg>
  );
}

function SessionIcon({ accent, active }: NodeIconProps) {
  return (
    <svg viewBox="0 0 20 20" className={cn("h-4.5 w-4.5", getAccentColor(accent, active))} fill="none" aria-hidden="true">
      <rect x="3" y="3" width="14" height="14" rx="3" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7 7h6M7 10h6M7 13h4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function TraceIcon({ accent, active }: NodeIconProps) {
  return (
    <svg viewBox="0 0 20 20" className={cn("h-4.5 w-4.5", getAccentColor(accent, active))} fill="none" aria-hidden="true">
      <rect x="4" y="4" width="8.5" height="8.5" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <rect x="7.5" y="7.5" width="8.5" height="8.5" rx="2" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function SpanIcon({ accent, active }: NodeIconProps) {
  return (
    <svg viewBox="0 0 20 20" className={cn("h-4.5 w-4.5", getAccentColor(accent, active))} fill="none" aria-hidden="true">
      <rect x="4" y="4" width="12" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="M7 10h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function EventIcon({ accent, active }: NodeIconProps) {
  return (
    <svg viewBox="0 0 20 20" className={cn("h-4.5 w-4.5", getAccentColor(accent, active))} fill="none" aria-hidden="true">
      <path
        d="M10 3.5L11.6 8.4L16.5 10L11.6 11.6L10 16.5L8.4 11.6L3.5 10L8.4 8.4L10 3.5Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function getAccentColor(accent: HierarchyAccent, active: boolean) {
  if (active) {
    return "text-violet-600";
  }

  switch (accent) {
    case "tool":
      return "text-pink-500";
    case "retriever":
      return "text-emerald-500";
    case "llm":
      return "text-amber-500";
    case "agent":
      return "text-violet-500";
    case "event":
      return "text-cyan-500";
    default:
      return "text-slate-500";
  }
}

function NodeIcon({ node, active }: { node: HierarchyNode; active: boolean }) {
  const accent = node.accent ?? "default";

  if (node.type === "session") {
    return <SessionIcon accent={accent} active={active} />;
  }

  if (node.type === "trace") {
    return <TraceIcon accent={accent} active={active} />;
  }

  if (node.type === "event") {
    return <EventIcon accent={accent} active={active} />;
  }

  return <SpanIcon accent={accent} active={active} />;
}

function normalizeText(value: string) {
  return value.trim().toLowerCase();
}

function applyCondense(nodes: HierarchyNode[], condenseSteps: boolean): HierarchyNode[] {
  function visit(node: HierarchyNode): HierarchyNode[] {
    const children = node.children.flatMap(visit);
    const nextNode: HierarchyNode = {
      ...node,
      children,
    };

    if (condenseSteps && node.condensable && children.length > 0) {
      return children;
    }

    return [nextNode];
  }

  return nodes.flatMap(visit);
}

function filterTree(
  nodes: HierarchyNode[],
  selectedType: string,
  selectedMetric: string,
  query: string,
): FilteredNode[] {
  const normalizedQuery = normalizeText(query);

  return nodes.flatMap((node) => {
    const children = filterTree(node.children, selectedType, selectedMetric, query);
    const searchable = normalizeText(node.searchableText ?? `${node.label} ${node.subtitle ?? ""} ${node.metric ?? ""}`);
    const matchesSearch = normalizedQuery.length === 0 || searchable.includes(normalizedQuery);
    const matchesType = selectedType === "all" || node.type === selectedType;
    const matchesMetric = selectedMetric === "all" || (node.metric ?? "") === selectedMetric;
    const matchesSelf = matchesSearch && matchesType && matchesMetric;

    if (!matchesSelf && children.length === 0) {
      return [];
    }

    return [
      {
        ...node,
        children,
      },
    ];
  });
}

function flattenIds(nodes: HierarchyNode[]): string[] {
  return nodes.flatMap((node) => [node.id, ...flattenIds(node.children)]);
}

function TreeNodeRow({
  node,
  depth,
  expandedIds,
  selectedNodeId,
  alwaysExpand,
  onToggle,
  onSelect,
}: {
  node: FilteredNode;
  depth: number;
  expandedIds: Record<string, boolean>;
  selectedNodeId?: string | null;
  alwaysExpand: boolean;
  onToggle: (nodeId: string) => void;
  onSelect: (node: HierarchyNode) => void;
}) {
  const hasChildren = node.children.length > 0;
  const isExpanded = hasChildren ? alwaysExpand || expandedIds[node.id] === true : false;
  const isActive = selectedNodeId === node.id;

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => onSelect(node)}
        className={cn(
          "group flex w-full items-center gap-2 rounded-2xl border px-3 py-2 text-left transition-all duration-200",
          isActive
            ? "border-violet-200 bg-violet-50/90 shadow-sm"
            : "border-transparent bg-transparent hover:border-gray-200 hover:bg-gray-50",
        )}
        style={{ paddingLeft: `${12 + depth * 18}px` }}
      >
        <span
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition-colors",
            hasChildren ? "hover:bg-white" : "opacity-0",
          )}
          onClick={(event) => {
            if (!hasChildren) {
              return;
            }

            event.stopPropagation();
            onToggle(node.id);
          }}
        >
          {hasChildren ? <ChevronIcon expanded={isExpanded} /> : <ChevronIcon expanded={false} />}
        </span>

        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border bg-white/90",
            isActive ? "border-violet-200 shadow-sm" : "border-gray-200",
          )}
        >
          <NodeIcon node={node} active={isActive} />
        </span>

        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-sm font-medium", isActive ? "text-violet-700" : "text-gray-900")}>
            {node.label}
          </span>
          {node.subtitle ? <span className="block truncate text-xs text-gray-500">{node.subtitle}</span> : null}
        </span>
      </button>

      {hasChildren ? (
        <div
          className={cn(
            "grid overflow-hidden transition-all duration-200 ease-out",
            isExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="space-y-1">
              {node.children.map((child) => (
                <TreeNodeRow
                  key={child.id}
                  node={child}
                  depth={depth + 1}
                  expandedIds={expandedIds}
                  selectedNodeId={selectedNodeId}
                  alwaysExpand={alwaysExpand}
                  onToggle={onToggle}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function EvaluationHierarchyPanel({
  tree,
  selectedNodeId,
  selectedTraceId,
  selectedSpanId,
  metricOptions = [],
  onSelectNode,
}: EvaluationHierarchyPanelProps) {
  const [condenseSteps, setCondenseSteps] = useState(false);
  const [selectedType, setSelectedType] = useState("all");
  const [selectedMetric, setSelectedMetric] = useState("all");
  const [query, setQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const condensedTree = useMemo(() => applyCondense(tree, condenseSteps), [condenseSteps, tree]);
  const filteredTree = useMemo(
    () => filterTree(condensedTree, selectedType, selectedMetric, query),
    [condensedTree, query, selectedMetric, selectedType],
  );

  const autoExpand = query.trim().length > 0 || selectedType !== "all" || selectedMetric !== "all";

  useEffect(() => {
    const nextExpanded: Record<string, boolean> = {};
    for (const nodeId of flattenIds(filteredTree)) {
      if (
        nodeId === selectedNodeId ||
        (selectedTraceId && nodeId.includes(selectedTraceId)) ||
        (selectedSpanId && nodeId.includes(selectedSpanId))
      ) {
        nextExpanded[nodeId] = true;
      }
    }

    setExpandedIds((current) => ({
      ...current,
      ...nextExpanded,
    }));
  }, [filteredTree, selectedNodeId, selectedSpanId, selectedTraceId]);

  function toggleExpanded(nodeId: string) {
    setExpandedIds((current) => ({
      ...current,
      [nodeId]: !current[nodeId],
    }));
  }

  const availableMetrics = useMemo(() => {
    return [...new Set(metricOptions.filter((option) => option.trim().length > 0))].sort((left, right) =>
      left.localeCompare(right),
    );
  }, [metricOptions]);

  return (
    <aside className="overflow-hidden rounded-[28px] border border-gray-200 bg-[#fbfbfd] shadow-sm">
      <div className="border-b border-gray-200 px-4 py-4">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Evaluation tree</span>
          <button
            type="button"
            onClick={() => setCondenseSteps((current) => !current)}
            className="flex items-center gap-2 text-sm text-gray-600"
          >
            <span
              className={cn(
                "relative inline-flex h-6 w-11 items-center rounded-full border transition-colors",
                condenseSteps ? "border-violet-300 bg-violet-500/90" : "border-gray-200 bg-gray-200",
              )}
            >
              <span
                className={cn(
                  "inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transition-transform",
                  condenseSteps ? "translate-x-5" : "translate-x-1",
                )}
              />
            </span>
            Condense steps
          </button>
        </div>

        <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_44px]">
          <select
            value={selectedType}
            onChange={(event) => setSelectedType(event.target.value)}
            className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
          >
            <option value="all">Type: All</option>
            <option value="session">Type: Session</option>
            <option value="trace">Type: Trace</option>
            <option value="span">Type: Span</option>
            <option value="event">Type: Event</option>
          </select>

          <select
            value={selectedMetric}
            onChange={(event) => setSelectedMetric(event.target.value)}
            className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
          >
            <option value="all">Metric: All</option>
            {availableMetrics.map((metric) => (
              <option key={metric} value={metric}>
                {metric}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-200 bg-white text-gray-500 transition hover:border-violet-200 hover:text-violet-600"
            aria-label="Search tree"
          >
            <SearchIcon />
          </button>
        </div>

        <div className="mt-2 flex items-center gap-2 rounded-2xl border border-gray-200 bg-white px-3 py-2">
          <SearchIcon />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search session, trace, step, or event"
            className="w-full bg-transparent text-sm text-gray-700 outline-none placeholder:text-gray-400"
          />
        </div>
      </div>

      <div className="max-h-[960px] overflow-auto px-3 py-3">
        {filteredTree.length > 0 ? (
          <div className="space-y-1.5">
            {filteredTree.map((node) => (
              <TreeNodeRow
                key={node.id}
                node={node}
                depth={0}
                expandedIds={expandedIds}
                selectedNodeId={selectedNodeId}
                alwaysExpand={autoExpand}
                onToggle={toggleExpanded}
                onSelect={onSelectNode}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-gray-200 bg-white px-4 py-6 text-sm text-gray-500">
            No hierarchy nodes match the current filters.
          </div>
        )}
      </div>
    </aside>
  );
}
