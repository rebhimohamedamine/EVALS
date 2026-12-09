"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Pagination } from "@/components/ui/pagination";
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
import { buildMetricFeedbackContext } from "./metric-results";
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
  expandCells?: boolean;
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
  streamId,
  detailMetricsByTraceId,
  initialSessionFilter,
  initialTraceIdFilter,
  hiddenColumns = [],
  selectedRowIds = new Set<string>(),
  onSelectionChange,
  metricColumns = [],
  metricValues = {},
  onSelectTrace,
  expandCells = false,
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
    <section className="rounded-lg border border-gray-200/80 bg-white">
      <div className="overflow-x-auto">
        <Table
          className="[&_th]:normal-case [&_th]:text-[11px] [&_th]:font-medium [&_th]:tracking-normal [&_th]:text-gray-950/50"
          style={{ minWidth: 1560 + metricColumns.length * 150 }}
        >
          <TableHeader>
            <TableRow className="hover:bg-white">
              <TableHead className="group w-12">
                <input
                  type="checkbox"
                  checked={allPageRowsSelected}
                  ref={(element) => {
                    if (element) element.indeterminate = somePageRowsSelected && !allPageRowsSelected;
                  }}
                  onChange={togglePage}
                  aria-label="Select all traces on this page"
                  className="h-4 w-4 rounded border-gray-300 opacity-0 accent-[#1F4B4A] transition-opacity group-hover:opacity-100 focus:opacity-100"
                />
              </TableHead>
              {!hidden.has("index") ? <TableHead>#</TableHead> : null}
              {!hidden.has("time") ? <TableHead>Time <span aria-hidden="true">↓</span></TableHead> : null}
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
                    className={`group h-11 cursor-pointer border-gray-200/30 hover:bg-gray-50/80 ${selectedRowIds.has(row.traceId) ? "bg-gray-50" : ""}`}
                    onClick={() => onSelectTrace?.(row)}
                  >
                    <TableCell onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedRowIds.has(row.traceId)}
                        onChange={() => toggleRow(row.traceId)}
                        aria-label={`Select trace ${row.traceId}`}
                        className={`h-4 w-4 rounded border-gray-300 accent-[#1F4B4A] transition-opacity ${selectedRowIds.has(row.traceId) ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"}`}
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
                        <span className={expandCells ? "whitespace-normal font-medium text-gray-800" : "block truncate font-medium text-gray-800"}>
                          {row.input.prompt}
                        </span>
                      </TableCell>
                    ) : null}
                    {!hidden.has("model") ? <TableCell className="whitespace-nowrap text-gray-800">{row.model}</TableCell> : null}
                    {!hidden.has("spans") ? (
                      <TableCell className="whitespace-nowrap tabular-nums text-gray-500">
                        {row.resolvedSpanCount.toLocaleString()}
                      </TableCell>
                    ) : null}
                    {!hidden.has("duration") ? (
                      <TableCell className="whitespace-nowrap text-gray-800">{formatDuration(row.durationMs)}</TableCell>
                    ) : null}
                    {!hidden.has("tokens") ? (
                      <TableCell className="whitespace-nowrap tabular-nums text-gray-500">
                        {row.totalTokens.toLocaleString()}
                      </TableCell>
                    ) : null}
                    {!hidden.has("tools") ? (
                      <TableCell className="max-w-[280px]" title={toolsLabel}>
                        <span className={expandCells ? "whitespace-normal" : "block truncate"}>{toolsLabel}</span>
                      </TableCell>
                    ) : null}
                    {!hidden.has("status") ? (
                      <TableCell>
                        <Badge
                          data-test="trace-status"
                          className={
                            row.status === "ok"
                              ? "rounded-full bg-emerald-100 text-emerald-700"
                              : "gap-1 rounded-full bg-red-100 font-semibold text-red-700"
                          }
                        >
                          {row.status === "error" ? (
                            <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                          ) : null}
                          {row.status}
                        </Badge>
                      </TableCell>
                    ) : null}
                    {metricColumns.map((metric) => (
                      <TableCell key={metric.key} className="whitespace-nowrap font-semibold tabular-nums text-gray-800">
                        <MetricResultCell
                          value={metricValues[row.traceId]?.[metric.key]}
                          subjectInput={{
                            role: row.input.role,
                            prompt: row.input.prompt,
                            context: row.input.context,
                          }}
                          subjectOutput={row.output}
                          feedbackContext={buildMetricFeedbackContext({
                            projectId,
                            streamId,
                            metricKey: metric.key,
                            entityLevel: "trace",
                            entityId: row.traceId,
                            traceId: row.traceId,
                            value: metricValues[row.traceId]?.[metric.key],
                          })}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                );
              })
            ) : (
              <TableRow>
                <TableCell className="h-28 text-center text-gray-500" colSpan={Math.max(1, visibleColumnCount)}>
                  <div className="space-y-2">
                    <p>No traces available for the selected filters.</p>
                    <p>
                      <Link
                        href={`/dashboard/projects/${encodeURIComponent(projectId)}/setup`}
                        className="font-medium text-[#1F4B4A] hover:underline"
                        data-test="trace-table-setup-cta"
                      >
                        Instrument this project
                      </Link>
                      {" · "}
                      send a first trace, then refresh.
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <Pagination
        pageIndex={pageIndex}
        totalPages={totalPages}
        onPageChange={setPageIndex}
      />
    </section>
  );
}
