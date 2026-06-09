"use client";

import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ObservabilityTrace, TraceDetailMetrics } from "@/types/observability";
import type { MetricResultColumn, MetricResultValues } from "./metric-results";
import { MetricResultCell } from "./MetricResultCell";

const PAGE_SIZE = 10;

type TraceTableProps = {
  rows: ObservabilityTrace[];
  projectId: string;
  streamId: string;
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>;
  initialSessionFilter?: string;
  initialTraceIdFilter?: string;
  hiddenColumns?: string[];
  selectedRowIds?: ReadonlySet<string>;
  onSelectionChange?: (selectedIds: Set<string>) => void;
  metricColumns?: MetricResultColumn[];
  metricValues?: MetricResultValues;
  onSelectTrace?: (row: ObservabilityTrace & { resolvedSessionId: string }) => void;
};

type TraceRowWithMetrics = ObservabilityTrace & {
  resolvedSpanCount: number;
  resolvedSessionId: string;
};

type TraceFilterColumn =
  | "all"
  | "time"
  | "traceId"
  | "sessionId"
  | "input"
  | "model"
  | "spans"
  | "duration"
  | "tokens"
  | "tools"
  | "status";

function truncateText(text: string, max = 100) {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function formatDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "0 ms";
  }

  if (durationMs < 1000) {
    return `${durationMs.toLocaleString()} ms`;
  }

  return `${(durationMs / 1000).toFixed(2)} s`;
}

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  return new Date(parsed).toLocaleString();
}

function formatTools(tools: string[]) {
  return tools.length > 0 ? tools.join(", ") : "No tools";
}

function matchesFilter(rawValue: string, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return true;
  }

  return rawValue.toLowerCase().includes(normalizedQuery);
}

function getTraceRowColumnValue(row: TraceRowWithMetrics, column: TraceFilterColumn) {
  const formattedTime = formatTimestamp(row.createdAt);
  const formattedDuration = formatDuration(row.durationMs);
  const toolsLabel = formatTools(row.toolCalls);

  switch (column) {
    case "time":
      return `${row.createdAt} ${formattedTime}`;
    case "traceId":
      return row.traceId;
    case "sessionId":
      return row.resolvedSessionId;
    case "input":
      return row.input.prompt;
    case "model":
      return row.model;
    case "spans":
      return `${row.resolvedSpanCount} ${row.resolvedSpanCount.toLocaleString()}`;
    case "duration":
      return `${row.durationMs} ${formattedDuration}`;
    case "tokens":
      return `${row.totalTokens} ${row.totalTokens.toLocaleString()}`;
    case "tools":
      return toolsLabel;
    case "status":
      return row.status;
    default:
      return [
        row.createdAt,
        formattedTime,
        row.traceId,
        row.resolvedSessionId,
        row.input.prompt,
        row.model,
        row.resolvedSpanCount.toString(),
        formattedDuration,
        row.totalTokens.toString(),
        toolsLabel,
        row.status,
      ].join(" ");
  }
}

function getInitialTraceFilterState(initialSessionFilter?: string, initialTraceIdFilter?: string) {
  const traceId = initialTraceIdFilter?.trim() ?? "";
  if (traceId.length > 0) {
    return {
      column: "traceId" as TraceFilterColumn,
      query: traceId,
    };
  }

  const sessionId = initialSessionFilter?.trim() ?? "";
  if (sessionId.length > 0) {
    return {
      column: "sessionId" as TraceFilterColumn,
      query: sessionId,
    };
  }

  return {
    column: "all" as TraceFilterColumn,
    query: "",
  };
}

export function TraceTable({
  rows,
  projectId,
  streamId: _streamId,
  detailMetricsByTraceId,
  initialSessionFilter,
  initialTraceIdFilter,
  hiddenColumns = [],
  selectedRowIds = new Set<string>(),
  onSelectionChange,
  metricColumns = [],
  metricValues = {},
  onSelectTrace,
}: TraceTableProps) {
  const initialState = getInitialTraceFilterState(initialSessionFilter, initialTraceIdFilter);
  const [pageIndex, setPageIndex] = useState(0);
  const [filterColumn, setFilterColumn] = useState<TraceFilterColumn>(initialState.column);
  const [filterQuery, setFilterQuery] = useState(initialState.query);
  const hidden = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);

  useEffect(() => {
    const nextState = getInitialTraceFilterState(initialSessionFilter, initialTraceIdFilter);
    setFilterColumn(nextState.column);
    setFilterQuery(nextState.query);
  }, [initialSessionFilter, initialTraceIdFilter]);

  const orderedRows = useMemo<TraceRowWithMetrics[]>(() => {
    return [...rows]
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .map((row) => ({
        ...row,
        resolvedSpanCount: detailMetricsByTraceId[row.traceId]?.spanCount ?? row.spanCount,
        resolvedSessionId: detailMetricsByTraceId[row.traceId]?.sessionId ?? row.sessionId,
      }));
  }, [detailMetricsByTraceId, rows]);

  const filteredRows = useMemo(() => {
    return orderedRows.filter((row) => {
      return matchesFilter(getTraceRowColumnValue(row, filterColumn), filterQuery);
    });
  }, [filterColumn, filterQuery, orderedRows]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));

  useEffect(() => {
    setPageIndex(0);
  }, [filterColumn, filterQuery, orderedRows.length]);

  useEffect(() => {
    if (pageIndex > totalPages - 1) {
      setPageIndex(Math.max(0, totalPages - 1));
    }
  }, [pageIndex, totalPages]);

  const startIndex = pageIndex * PAGE_SIZE;
  const pageRows = useMemo(() => {
    return filteredRows.slice(startIndex, startIndex + PAGE_SIZE);
  }, [filteredRows, startIndex]);
  const allPageRowsSelected =
    pageRows.length > 0 && pageRows.every((row) => selectedRowIds.has(row.traceId));
  const somePageRowsSelected = pageRows.some((row) => selectedRowIds.has(row.traceId));

  function toggleRow(rowId: string) {
    const next = new Set(selectedRowIds);
    if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    onSelectionChange?.(next);
  }

  function togglePage() {
    const next = new Set(selectedRowIds);
    if (allPageRowsSelected) pageRows.forEach((row) => next.delete(row.traceId));
    else pageRows.forEach((row) => next.add(row.traceId));
    onSelectionChange?.(next);
  }

  const visibleColumnCount = [
    true,
    !hidden.has("index"),
    !hidden.has("time"),
    !hidden.has("traceId"),
    !hidden.has("sessionId"),
    !hidden.has("input"),
    !hidden.has("model"),
    !hidden.has("spans"),
    !hidden.has("duration"),
    !hidden.has("tokens"),
    !hidden.has("tools"),
    !hidden.has("status"),
    ...metricColumns.map(() => true),
  ].filter(Boolean).length;

  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="space-y-3 border-b border-gray-200 px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Traces</h2>
          <p className="text-xs text-gray-500">Each row is a user question inside a conversation.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterColumn}
            onChange={(event) => setFilterColumn(event.target.value as TraceFilterColumn)}
            className="h-9 min-w-[180px] rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700"
          >
            <option value="all">All columns</option>
            <option value="time">Time</option>
            <option value="traceId">Trace ID</option>
            <option value="sessionId">Session</option>
            <option value="input">Input</option>
            <option value="model">Model</option>
            <option value="spans">Spans</option>
            <option value="duration">Duration</option>
            <option value="tokens">Tokens</option>
            <option value="tools">Tools</option>
            <option value="status">Status</option>
          </select>
          <Input
            value={filterQuery}
            onChange={(event) => setFilterQuery(event.target.value)}
            placeholder="Filter and Search"
            className="h-9 min-w-[220px] flex-1"
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <Table style={{ minWidth: 1560 + metricColumns.length * 150 }}>
          <TableHeader>
            <TableRow className="hover:bg-white">
              <TableHead className="w-12">
                <input
                  type="checkbox"
                  checked={allPageRowsSelected}
                  ref={(element) => {
                    if (element) element.indeterminate = somePageRowsSelected && !allPageRowsSelected;
                  }}
                  onChange={togglePage}
                  aria-label="Select all traces on this page"
                  className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                />
              </TableHead>
              {!hidden.has("index") ? <TableHead>#</TableHead> : null}
              {!hidden.has("time") ? <TableHead>Time</TableHead> : null}
              {!hidden.has("traceId") ? <TableHead>Trace ID</TableHead> : null}
              {!hidden.has("sessionId") ? <TableHead>Session</TableHead> : null}
              {!hidden.has("input") ? <TableHead>Input</TableHead> : null}
              {!hidden.has("model") ? <TableHead>Model</TableHead> : null}
              {!hidden.has("spans") ? <TableHead>Spans</TableHead> : null}
              {!hidden.has("duration") ? <TableHead>Duration</TableHead> : null}
              {!hidden.has("tokens") ? <TableHead>Tokens</TableHead> : null}
              {!hidden.has("tools") ? <TableHead>Tools</TableHead> : null}
              {!hidden.has("status") ? <TableHead>Status</TableHead> : null}
              {metricColumns.map((metric) => (
                <TableHead key={metric.key}>{metric.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>

          <TableBody>
            {pageRows.length > 0 ? (
              pageRows.map((row, index) => {
                const toolsLabel = formatTools(row.toolCalls);

                return (
                  <TableRow
                    key={row.traceId}
                    className={selectedRowIds.has(row.traceId) ? "cursor-pointer bg-gray-50" : "cursor-pointer"}
                    onClick={() => onSelectTrace?.(row)}
                  >
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedRowIds.has(row.traceId)}
                        onChange={() => toggleRow(row.traceId)}
                        aria-label={`Select trace ${row.traceId}`}
                        className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                      />
                    </TableCell>
                    {!hidden.has("index") ? (
                      <TableCell className="font-medium text-gray-800">{startIndex + index + 1}</TableCell>
                    ) : null}
                    {!hidden.has("time") ? (
                      <TableCell className="whitespace-nowrap">{formatTimestamp(row.createdAt)}</TableCell>
                    ) : null}
                    {!hidden.has("traceId") ? (
                      <TableCell className="whitespace-nowrap">
                        <span className="font-medium text-gray-800" title={row.traceId}>
                          {truncateText(row.traceId, 26)}
                        </span>
                      </TableCell>
                    ) : null}
                    {!hidden.has("sessionId") ? (
                      <TableCell className="whitespace-nowrap text-gray-800" title={row.resolvedSessionId}>
                        {truncateText(row.resolvedSessionId, 26)}
                      </TableCell>
                    ) : null}
                    {!hidden.has("input") ? (
                      <TableCell className="max-w-[320px]" title={row.input.prompt}>
                        <span className="font-medium text-gray-800">{truncateText(row.input.prompt)}</span>
                      </TableCell>
                    ) : null}
                    {!hidden.has("model") ? <TableCell className="whitespace-nowrap text-gray-800">{row.model}</TableCell> : null}
                    {!hidden.has("spans") ? (
                      <TableCell className="whitespace-nowrap tabular-nums text-gray-800">
                        {row.resolvedSpanCount.toLocaleString()}
                      </TableCell>
                    ) : null}
                    {!hidden.has("duration") ? (
                      <TableCell className="whitespace-nowrap text-gray-800">{formatDuration(row.durationMs)}</TableCell>
                    ) : null}
                    {!hidden.has("tokens") ? (
                      <TableCell className="whitespace-nowrap tabular-nums text-gray-800">
                        {row.totalTokens.toLocaleString()}
                      </TableCell>
                    ) : null}
                    {!hidden.has("tools") ? (
                      <TableCell className="max-w-[280px]" title={toolsLabel}>
                        <span className="line-clamp-2">{toolsLabel}</span>
                      </TableCell>
                    ) : null}
                    {!hidden.has("status") ? (
                      <TableCell>
                        <Badge
                          className={
                            row.status === "ok"
                              ? "rounded-full bg-emerald-100 text-emerald-700"
                              : "rounded-full bg-red-100 text-red-700"
                          }
                        >
                          {row.status}
                        </Badge>
                      </TableCell>
                    ) : null}
                    {metricColumns.map((metric) => (
                      <TableCell key={metric.key} className="whitespace-nowrap font-semibold tabular-nums text-gray-800">
                        <MetricResultCell value={metricValues[row.traceId]?.[metric.key]} />
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })
            ) : (
              <TableRow>
                <TableCell className="h-24 text-center text-gray-500" colSpan={Math.max(1, visibleColumnCount)}>
                  No traces available for the selected filters.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between border-t border-gray-200 px-4 py-3 sm:px-5">
        <p className="text-xs text-gray-500">
          Page {pageIndex + 1} of {totalPages}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPageIndex((current) => Math.max(0, current - 1))}
            disabled={pageIndex === 0}
          >
            Previous
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPageIndex((current) => Math.min(totalPages - 1, current + 1))}
            disabled={pageIndex >= totalPages - 1}
          >
            Next page
          </Button>
        </div>
      </div>
    </section>
  );
}
