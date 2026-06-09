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
import type { MetricResultColumn, MetricResultValues } from "./metric-results";
import { MetricResultCell } from "./MetricResultCell";

const PAGE_SIZE = 10;

export type SpanExecutionRow = {
  id: string;
  traceId: string;
  spanId: string;
  time: string;
  operation: string;
  toolCall: string;
  durationMs: number;
  status: "ok" | "error";
  details: string;
};

type SpanExecutionsTableProps = {
  rows: SpanExecutionRow[];
  projectId: string;
  streamId: string;
  initialTraceFilter?: string;
  hiddenColumns?: string[];
  selectedRowIds?: ReadonlySet<string>;
  onSelectionChange?: (selectedIds: Set<string>) => void;
  metricColumns?: MetricResultColumn[];
  metricValues?: MetricResultValues;
  onSelectSpan?: (row: SpanExecutionRow) => void;
};

type SpanFilterColumn =
  | "all"
  | "time"
  | "traceId"
  | "spanId"
  | "operation"
  | "toolCall"
  | "duration"
  | "status"
  | "details";

function truncateText(text: string, max = 110) {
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

function formatTime(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  return new Date(parsed).toLocaleString();
}

function matchesFilter(rawValue: string, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return true;
  }

  return rawValue.toLowerCase().includes(normalizedQuery);
}

function getSpanRowColumnValue(row: SpanExecutionRow, column: SpanFilterColumn) {
  const formattedTime = formatTime(row.time);
  const formattedDuration = formatDuration(row.durationMs);

  switch (column) {
    case "time":
      return `${row.time} ${formattedTime}`;
    case "traceId":
      return row.traceId;
    case "spanId":
      return row.spanId;
    case "operation":
      return row.operation;
    case "toolCall":
      return row.toolCall;
    case "duration":
      return `${row.durationMs} ${formattedDuration}`;
    case "status":
      return row.status;
    case "details":
      return row.details;
    default:
      return [
        row.time,
        formattedTime,
        row.traceId,
        row.spanId,
        row.operation,
        row.toolCall,
        formattedDuration,
        row.status,
        row.details,
      ].join(" ");
  }
}

function getInitialSpanFilterState(initialTraceFilter?: string) {
  const traceId = initialTraceFilter?.trim() ?? "";

  if (traceId.length > 0) {
    return {
      column: "traceId" as SpanFilterColumn,
      query: traceId,
    };
  }

  return {
    column: "all" as SpanFilterColumn,
    query: "",
  };
}

export function SpanExecutionsTable({
  rows,
  projectId,
  streamId: _streamId,
  initialTraceFilter,
  hiddenColumns = [],
  selectedRowIds = new Set<string>(),
  onSelectionChange,
  metricColumns = [],
  metricValues = {},
  onSelectSpan,
}: SpanExecutionsTableProps) {
  const initialState = getInitialSpanFilterState(initialTraceFilter);
  const [pageIndex, setPageIndex] = useState(0);
  const [filterColumn, setFilterColumn] = useState<SpanFilterColumn>(initialState.column);
  const [filterQuery, setFilterQuery] = useState(initialState.query);
  const hidden = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);

  useEffect(() => {
    const nextState = getInitialSpanFilterState(initialTraceFilter);
    setFilterColumn(nextState.column);
    setFilterQuery(nextState.query);
  }, [initialTraceFilter]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      return matchesFilter(getSpanRowColumnValue(row, filterColumn), filterQuery);
    });
  }, [filterColumn, filterQuery, rows]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));

  useEffect(() => {
    setPageIndex(0);
  }, [filterColumn, filterQuery, rows.length]);

  useEffect(() => {
    if (pageIndex > totalPages - 1) {
      setPageIndex(Math.max(0, totalPages - 1));
    }
  }, [pageIndex, totalPages]);

  const startIndex = pageIndex * PAGE_SIZE;
  const pageRows = useMemo(() => {
    return filteredRows.slice(startIndex, startIndex + PAGE_SIZE);
  }, [filteredRows, startIndex]);
  const allPageRowsSelected = pageRows.length > 0 && pageRows.every((row) => selectedRowIds.has(row.id));
  const somePageRowsSelected = pageRows.some((row) => selectedRowIds.has(row.id));

  function toggleRow(rowId: string) {
    const next = new Set(selectedRowIds);
    if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    onSelectionChange?.(next);
  }

  function togglePage() {
    const next = new Set(selectedRowIds);
    if (allPageRowsSelected) pageRows.forEach((row) => next.delete(row.id));
    else pageRows.forEach((row) => next.add(row.id));
    onSelectionChange?.(next);
  }

  const visibleColumnCount = [
    true,
    !hidden.has("index"),
    !hidden.has("time"),
    !hidden.has("traceId"),
    !hidden.has("spanId"),
    !hidden.has("operation"),
    !hidden.has("toolCall"),
    !hidden.has("duration"),
    !hidden.has("status"),
    !hidden.has("details"),
    ...metricColumns.map(() => true),
  ].filter(Boolean).length;

  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="space-y-3 border-b border-gray-200 px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Span Executions</h2>
          <p className="text-xs text-gray-500">Execution-level span details, including tool-call metadata.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterColumn}
            onChange={(event) => setFilterColumn(event.target.value as SpanFilterColumn)}
            className="h-9 min-w-[180px] rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700"
          >
            <option value="all">All columns</option>
            <option value="time">Time</option>
            <option value="traceId">Trace ID</option>
            <option value="spanId">Span ID</option>
            <option value="operation">Operation</option>
            <option value="toolCall">Tool Call</option>
            <option value="duration">Duration</option>
            <option value="status">Status</option>
            <option value="details">Details</option>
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
        <Table style={{ minWidth: 1520 + metricColumns.length * 150 }}>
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
                  aria-label="Select all spans on this page"
                  className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                />
              </TableHead>
              {!hidden.has("index") ? <TableHead>#</TableHead> : null}
              {!hidden.has("time") ? <TableHead>Time</TableHead> : null}
              {!hidden.has("traceId") ? <TableHead>Trace</TableHead> : null}
              {!hidden.has("spanId") ? <TableHead>Span</TableHead> : null}
              {!hidden.has("operation") ? <TableHead>Operation</TableHead> : null}
              {!hidden.has("toolCall") ? <TableHead>Tool Call</TableHead> : null}
              {!hidden.has("duration") ? <TableHead>Duration</TableHead> : null}
              {!hidden.has("status") ? <TableHead>Status</TableHead> : null}
              {!hidden.has("details") ? <TableHead>Execution Details</TableHead> : null}
              {metricColumns.map((metric) => (
                <TableHead key={metric.key}>{metric.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>

          <TableBody>
            {pageRows.length > 0 ? (
              pageRows.map((row, index) => (
                <TableRow
                  key={row.id}
                  className={selectedRowIds.has(row.id) ? "cursor-pointer bg-gray-50" : "cursor-pointer"}
                  onClick={() => onSelectSpan?.(row)}
                >
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedRowIds.has(row.id)}
                      onChange={() => toggleRow(row.id)}
                      aria-label={`Select span ${row.spanId}`}
                      className="h-4 w-4 rounded border-gray-300 accent-gray-900"
                    />
                  </TableCell>
                  {!hidden.has("index") ? (
                    <TableCell className="font-medium text-gray-800">{startIndex + index + 1}</TableCell>
                  ) : null}
                  {!hidden.has("time") ? (
                    <TableCell className="whitespace-nowrap text-gray-800">{formatTime(row.time)}</TableCell>
                  ) : null}
                  {!hidden.has("traceId") ? (
                    <TableCell>
                      <span className="font-medium text-gray-800">{truncateText(row.traceId, 24)}</span>
                    </TableCell>
                  ) : null}
                  {!hidden.has("spanId") ? (
                    <TableCell className="whitespace-nowrap text-gray-800" title={row.spanId}>
                      {truncateText(row.spanId, 24)}
                    </TableCell>
                  ) : null}
                  {!hidden.has("operation") ? (
                    <TableCell className="max-w-[220px] text-gray-800" title={row.operation}>
                      {truncateText(row.operation, 44)}
                    </TableCell>
                  ) : null}
                  {!hidden.has("toolCall") ? (
                    <TableCell className="max-w-[260px] text-gray-800" title={row.toolCall}>
                      {truncateText(row.toolCall, 48)}
                    </TableCell>
                  ) : null}
                  {!hidden.has("duration") ? (
                    <TableCell className="whitespace-nowrap text-gray-800">{formatDuration(row.durationMs)}</TableCell>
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
                  {!hidden.has("details") ? (
                    <TableCell className="max-w-[380px] text-gray-700" title={row.details}>
                      {truncateText(row.details)}
                    </TableCell>
                  ) : null}
                  {metricColumns.map((metric) => (
                    <TableCell key={metric.key} className="whitespace-nowrap font-semibold tabular-nums text-gray-800">
                      <MetricResultCell value={metricValues[row.id]?.[metric.key]} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell className="h-24 text-center text-gray-500" colSpan={Math.max(1, visibleColumnCount)}>
                  No span details available for the selected filters.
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
