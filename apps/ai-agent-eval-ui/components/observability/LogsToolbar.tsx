"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, LayoutGrid, PanelsTopLeft, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type LogsToolbarProps = {
  activeLogsView: "sessions" | "traces" | "spans";
  viewMode: "all" | "high-span" | "tool-errors";
  timeRange: "1h" | "24h" | "7d" | "30d" | "all";
  searchQuery: string;
  searchColumn: string;
  sessionCount: number;
  traceCount: number;
  spanCount: number;
  columnVisibilityOptions: Array<{ key: string; label: string; visible: boolean }>;
  onLogsViewChange: (value: "sessions" | "traces" | "spans") => void;
  onViewModeChange: (value: "all" | "high-span" | "tool-errors") => void;
  onTimeRangeChange: (value: "1h" | "24h" | "7d" | "30d" | "all") => void;
  onSearchQueryChange: (value: string) => void;
  onSearchColumnChange: (value: string) => void;
  onToggleColumnVisibility: (columnKey: string) => void;
};

export function LogsToolbar({
  activeLogsView,
  viewMode,
  timeRange,
  searchQuery,
  searchColumn,
  sessionCount,
  traceCount,
  spanCount,
  columnVisibilityOptions,
  onLogsViewChange,
  onViewModeChange,
  onTimeRangeChange,
  onSearchQueryChange,
  onSearchColumnChange,
  onToggleColumnVisibility,
}: LogsToolbarProps) {
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const sessionLabel = sessionCount >= 1000 ? `${(sessionCount / 1000).toFixed(1)}K` : sessionCount;
  const traceLabel = traceCount >= 1000 ? `${(traceCount / 1000).toFixed(1)}K` : traceCount;
  const spanLabel = spanCount >= 1000 ? `${(spanCount / 1000).toFixed(1)}K` : spanCount;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (!menuRef.current) {
        return;
      }

      const target = event.target as Node;
      if (!menuRef.current.contains(target)) {
        setShowColumnMenu(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const searchColumnOptions =
    activeLogsView === "sessions"
      ? [
          { value: "all", label: "All session columns" },
          { value: "sessionId", label: "Session" },
          { value: "traces", label: "Traces" },
          { value: "tokens", label: "Tokens" },
          { value: "duration", label: "Duration" },
          { value: "firstMessage", label: "First message" },
          { value: "lastActive", label: "Last active" },
        ]
      : activeLogsView === "traces"
        ? [
            { value: "all", label: "All trace columns" },
            { value: "time", label: "Time" },
            { value: "traceId", label: "Trace ID" },
            { value: "sessionId", label: "Session" },
            { value: "input", label: "Input" },
            { value: "model", label: "Model" },
            { value: "spans", label: "Spans" },
            { value: "duration", label: "Duration" },
            { value: "tokens", label: "Tokens" },
            { value: "tools", label: "Tools" },
            { value: "status", label: "Status" },
          ]
        : [
            { value: "all", label: "All span columns" },
            { value: "time", label: "Time" },
            { value: "traceId", label: "Trace ID" },
            { value: "spanId", label: "Span ID" },
            { value: "operation", label: "Operation" },
            { value: "toolCall", label: "Tool call" },
            { value: "duration", label: "Duration" },
            { value: "status", label: "Status" },
            { value: "details", label: "Details" },
          ];

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
        <div className="relative" ref={menuRef}>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-10 w-10 rounded-xl border-gray-200 text-gray-600"
            aria-label="Show or hide table columns"
            onClick={() => setShowColumnMenu((current) => !current)}
          >
            <PanelsTopLeft className="h-4 w-4" />
          </Button>

          {showColumnMenu ? (
            <div className="absolute left-0 top-12 z-20 w-56 rounded-lg border border-gray-200 bg-white p-3 shadow-lg">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Visible Columns</p>
              <div className="space-y-2">
                {columnVisibilityOptions.map((option) => (
                  <label key={option.key} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      checked={option.visible}
                      onChange={() => onToggleColumnVisibility(option.key)}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <label className="relative min-w-[170px]">
          <span className="sr-only">Trace view mode</span>
          <LayoutGrid className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <select
            value={viewMode}
            onChange={(event) =>
              onViewModeChange(event.target.value as "all" | "high-span" | "tool-errors")
            }
            className="h-10 w-full appearance-none rounded-xl border border-gray-200 bg-gray-50 pl-9 pr-8 text-sm font-medium text-gray-800"
          >
            <option value="all">Default View</option>
            <option value="high-span">High Span Count</option>
            <option value="tool-errors">Tool Error Traces</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-gray-400" />
        </label>

        <div className="flex h-10 items-center rounded-xl border border-gray-200 bg-gray-50 px-1">
          <button
            type="button"
            onClick={() => onLogsViewChange("sessions")}
            className={`inline-flex items-center rounded-lg px-3 py-1.5 text-sm transition-colors ${
              activeLogsView === "sessions"
                ? "bg-white font-semibold text-gray-900 shadow-sm ring-1 ring-gray-200"
                : "font-medium text-gray-600 hover:text-gray-900"
            }`}
          >
            Sessions
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                activeLogsView === "sessions" ? "bg-gray-900 text-white" : "bg-gray-200 text-gray-700"
              }`}
            >
              {sessionLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onLogsViewChange("traces")}
            className={`inline-flex items-center rounded-lg px-3 py-1.5 text-sm transition-colors ${
              activeLogsView === "traces"
                ? "bg-white font-semibold text-gray-900 shadow-sm ring-1 ring-gray-200"
                : "font-medium text-gray-600 hover:text-gray-900"
            }`}
          >
            Traces
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                activeLogsView === "traces" ? "bg-gray-900 text-white" : "bg-gray-200 text-gray-700"
              }`}
            >
              {traceLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onLogsViewChange("spans")}
            className={`inline-flex items-center rounded-lg px-3 py-1.5 text-sm transition-colors ${
              activeLogsView === "spans"
                ? "bg-white font-semibold text-gray-900 shadow-sm ring-1 ring-gray-200"
                : "font-medium text-gray-600 hover:text-gray-900"
            }`}
          >
            Spans
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                activeLogsView === "spans" ? "bg-gray-900 text-white" : "bg-gray-200 text-gray-700"
              }`}
            >
              {spanLabel}
            </span>
          </button>
        </div>

        <label className="relative min-w-[185px]">
          <span className="sr-only">Time range</span>
          <CalendarDays className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-500" />
          <select
            value={timeRange}
            onChange={(event) =>
              onTimeRangeChange(event.target.value as "1h" | "24h" | "7d" | "30d" | "all")
            }
            className="h-10 w-full appearance-none rounded-xl border border-gray-200 bg-white pl-10 pr-8 text-sm font-semibold text-gray-800"
          >
            <option value="all">All time</option>
            <option value="1h">Last hour</option>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last week</option>
            <option value="30d">Last month</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-gray-400" />
        </label>

        <label className="relative min-w-[220px]">
          <span className="sr-only">Filter by column</span>
          <select
            value={searchColumn}
            onChange={(event) => onSearchColumnChange(event.target.value)}
            className="h-10 w-full appearance-none rounded-xl border border-gray-200 bg-white px-3 pr-8 text-sm font-medium text-gray-800"
          >
            {searchColumnOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-gray-400" />
        </label>

        <label className="relative min-w-[260px] flex-1">
          <span className="sr-only">Search and filter</span>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-gray-400" />
          <Input
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            placeholder="Search and filter"
            className="h-10 rounded-xl border-gray-200 pl-9"
          />
        </label>

        <Button
          type="button"
          variant="outline"
          disabled
          className="h-10 rounded-xl border-gray-200 px-4 text-sm font-semibold text-gray-400"
        >
          Compute Metrics
        </Button>
      </div>
    </section>
  );
}
