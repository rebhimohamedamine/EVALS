"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Database,
  Layers,
  MessageCircle,
  Network,
  Search,
  SquareDot,
  Wrench,
  X,
} from "lucide-react";

import { cn } from "@/lib/utils";

export type HierarchyNodeType = "session" | "trace" | "span" | "event";
export type HierarchyAccent =
  | "session"
  | "trace"
  | "agent"
  | "tool"
  | "retriever"
  | "llm"
  | "message"
  | "event"
  | "default";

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
  tag?: string | null;
  metric?: string | null;
  durationMs?: number | null;
  status?: string | null;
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

function compactId(value: string) {
  return value.length > 13 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function looksLikeIdentifier(value: string) {
  return (
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value) ||
    (/^[a-z0-9_-]{20,}$/i.test(value) && !value.includes(" "))
  );
}

function formatDuration(durationMs?: number | null) {
  if (durationMs === null || durationMs === undefined || !Number.isFinite(durationMs)) {
    return "";
  }
  if (durationMs < 1) return "<1 ms";
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  return `${(durationMs / 1000).toFixed(2)} s`;
}

function NodeIcon({ node }: { node: HierarchyNode }) {
  const iconClass = "h-3.5 w-3.5 text-[#534AB7]";
  let Icon = SquareDot;

  if (node.type === "session") Icon = Layers;
  else if (node.accent === "llm") Icon = Brain;
  else if (node.accent === "tool") Icon = Wrench;
  else if (node.accent === "agent" || node.type === "trace") Icon = Network;
  else if (node.accent === "retriever") Icon = Database;
  else if (node.accent === "message" || node.type === "event") Icon = MessageCircle;

  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-violet-50">
      <Icon className={iconClass} strokeWidth={1.8} />
    </span>
  );
}

function normalizeText(value: string) {
  return value.trim().toLowerCase();
}

function filterTree(
  nodes: HierarchyNode[],
  selectedType: string,
  latency: string,
  query: string,
): FilteredNode[] {
  const normalizedQuery = normalizeText(query);

  return nodes.flatMap((node) => {
    const children = filterTree(node.children, selectedType, latency, query);
    const searchable = normalizeText(
      node.searchableText ?? `${node.label} ${node.subtitle ?? ""} ${node.metric ?? ""}`,
    );
    const matchesSearch = normalizedQuery.length === 0 || searchable.includes(normalizedQuery);
    const matchesType =
      selectedType === "all" ||
      node.type === selectedType ||
      (node.type === "span" && node.accent === selectedType);
    const duration = node.durationMs ?? 0;
    const matchesLatency =
      latency === "all" ||
      (latency === "fast" && duration < 100) ||
      (latency === "medium" && duration >= 100 && duration < 1000) ||
      (latency === "slow" && duration >= 1000);

    if (!(matchesSearch && matchesType && matchesLatency) && children.length === 0) {
      return [];
    }

    return [{ ...node, children }];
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
  const isExpanded = hasChildren && (alwaysExpand || expandedIds[node.id] === true);
  const isActive = selectedNodeId === node.id;
  const isUuidRoot = node.type === "session" && looksLikeIdentifier(node.label);
  const rootId = isUuidRoot ? node.label : "";

  return (
    <div className="relative">
      {depth > 0 ? (
        <span
          className="pointer-events-none absolute -top-5 h-10 w-3 rounded-bl-md border-b border-l border-gray-300/50"
          style={{ left: `${17 + (depth - 1) * 20}px` }}
        />
      ) : null}

      <button
        type="button"
        onClick={() => onSelect(node)}
        className={cn(
          "group flex h-10 w-full min-w-0 items-center gap-2 overflow-hidden border-l-2 pr-2 text-left transition-colors",
          isActive
            ? "border-l-[#534AB7] bg-gray-100"
            : "border-l-transparent hover:bg-gray-50",
        )}
        style={{ paddingLeft: `${8 + depth * 20}px` }}
      >
        {hasChildren ? (
          <span
            className="flex h-4 w-3 shrink-0 items-center justify-center text-gray-400"
            onClick={(event) => {
              event.stopPropagation();
              onToggle(node.id);
            }}
          >
            <ChevronRight
              className={cn("h-3 w-3 transition-transform", isExpanded && "rotate-90")}
              strokeWidth={2}
            />
          </span>
        ) : (
          <span className="w-3 shrink-0" />
        )}

        <NodeIcon node={node} />

        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {isUuidRoot ? (
            <span
              className="truncate rounded-md bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-gray-500"
              title={rootId}
            >
              {compactId(rootId)}
            </span>
          ) : (
            <span className="truncate text-[13px] text-gray-900" title={node.label}>
              {node.label}
            </span>
          )}
          {node.tag ? (
            <span className="max-w-[72px] shrink-0 truncate rounded-md bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] text-[#534AB7]">
              {node.tag}
            </span>
          ) : null}
        </span>

        {node.durationMs !== null && node.durationMs !== undefined ? (
          <span className="shrink-0 rounded-md bg-gray-100 px-2 py-1 font-mono text-[11px] text-gray-500">
            {formatDuration(node.durationMs)}
          </span>
        ) : null}
      </button>

      {hasChildren && isExpanded ? (
        <div>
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
      ) : null}
    </div>
  );
}

export function EvaluationHierarchyPanel({
  tree,
  selectedNodeId,
  selectedTraceId,
  selectedSpanId,
  onSelectNode,
}: EvaluationHierarchyPanelProps) {
  const [selectedType, setSelectedType] = useState("all");
  const [latency, setLatency] = useState("all");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const filteredTree = useMemo(
    () => filterTree(tree, selectedType, latency, query),
    [latency, query, selectedType, tree],
  );
  const autoExpand = query.trim().length > 0 || selectedType !== "all" || latency !== "all";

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
    if (filteredTree[0]) nextExpanded[filteredTree[0].id] = true;
    setExpandedIds((current) => ({ ...current, ...nextExpanded }));
  }, [filteredTree, selectedNodeId, selectedSpanId, selectedTraceId]);

  function toggleExpanded(nodeId: string) {
    setExpandedIds((current) => ({ ...current, [nodeId]: !current[nodeId] }));
  }

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-gray-200/60 px-3">
        <label className="relative">
          <select
            value={selectedType}
            onChange={(event) => setSelectedType(event.target.value)}
            className="h-8 appearance-none rounded-full border border-gray-200 bg-white pl-3 pr-7 text-[13px] text-gray-700"
          >
            <option value="all">Type: All</option>
            <option value="llm">Type: Model</option>
            <option value="tool">Type: Tool</option>
            <option value="agent">Type: Agent</option>
            <option value="retriever">Type: Retrieval</option>
            <option value="message">Type: Message</option>
            <option value="trace">Type: Trace</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-2.5 h-3 w-3 text-gray-400" />
        </label>

        <label className="relative">
          <select
            value={latency}
            onChange={(event) => setLatency(event.target.value)}
            className="h-8 appearance-none rounded-full border border-gray-200 bg-white pl-3 pr-7 text-[13px] text-gray-700"
          >
            <option value="all">Latency</option>
            <option value="fast">&lt; 100 ms</option>
            <option value="medium">100 ms – 1 s</option>
            <option value="slow">≥ 1 s</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-2.5 h-3 w-3 text-gray-400" />
        </label>

        {searchOpen ? (
          <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-full border border-gray-200 px-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search steps"
              className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-gray-400"
            />
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              aria-label="Close search"
            >
              <X className="h-3.5 w-3.5 text-gray-400" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 text-gray-500 hover:bg-gray-50"
            aria-label="Search tree"
          >
            <Search className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden py-1 [scrollbar-width:thin]">
        {filteredTree.length > 0 ? (
          filteredTree.map((node) => (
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
          ))
        ) : (
          <div className="px-4 py-8 text-center text-[13px] text-gray-500">
            No steps match these filters.
          </div>
        )}
      </div>
    </aside>
  );
}
