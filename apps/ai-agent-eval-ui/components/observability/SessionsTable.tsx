"use client";

import { useEffect, useMemo, useState } from "react";

import { Pagination } from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { MetricResultColumn, MetricResultValues } from "./metric-results";
import { buildMetricFeedbackContext } from "./metric-results";
import { MetricResultCell } from "./MetricResultCell";

const PAGE_SIZE = 10;

export type SessionTableRow = {
  sessionId: string;
  representativeTraceId: string;
  traces: number;
  tokens: number;
  durationMs: number;
  firstMessage: string;
  lastActive: string;
};

type SessionsTableProps = {
  rows: SessionTableRow[];
  projectId: string;
  streamId: string;
  hiddenColumns?: string[];
  selectedRowIds?: ReadonlySet<string>;
  onSelectionChange?: (selectedIds: Set<string>) => void;
  metricColumns?: MetricResultColumn[];
  metricValues?: MetricResultValues;
  onSelectSession?: (row: SessionTableRow) => void;
  activeSessionId?: string | null;
  expandCells?: boolean;
};

type SessionFilterColumn =
  | "all"
  | "sessionId"
  | "traces"
  | "tokens"
  | "duration"
  | "firstMessage"
  | "lastActive";

function truncateText(text: string, max = 120) {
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

function formatLastActive(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  const diffMinutes = Math.floor((Date.now() - parsed) / 60_000);
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes} min ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} hr ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
  return new Date(parsed).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function compactId(value: string) {
  return value.length > 13 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function matchesFilter(rawValue: string, query: string) {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) {
    return true;
  }

  return rawValue.toLowerCase().includes(normalizedQuery);
}

function getSessionRowColumnValue(row: SessionTableRow, column: SessionFilterColumn) {
  const durationLabel = formatDuration(row.durationMs);
  const lastActiveLabel = formatLastActive(row.lastActive);

  switch (column) {
    case "sessionId":
      return row.sessionId;
    case "traces":
      return `${row.traces} ${row.traces.toLocaleString()}`;
    case "tokens":
      return `${row.tokens} ${row.tokens.toLocaleString()}`;
    case "duration":
      return `${row.durationMs} ${durationLabel}`;
    case "firstMessage":
      return row.firstMessage;
    case "lastActive":
      return `${row.lastActive} ${lastActiveLabel}`;
    default:
      return [
        row.sessionId,
        row.traces.toString(),
        row.tokens.toString(),
        durationLabel,
        row.firstMessage,
        row.lastActive,
        lastActiveLabel,
      ].join(" ");
  }
}

export function SessionsTable({
  rows,
  projectId,
  streamId,
  hiddenColumns = [],
  selectedRowIds = new Set<string>(),
  onSelectionChange,
  metricColumns = [],
  metricValues = {},
  onSelectSession,
  activeSessionId = null,
  expandCells = false,
}: SessionsTableProps) {
  const [pageIndex, setPageIndex] = useState(0);
  const [filterColumn, setFilterColumn] = useState<SessionFilterColumn>("all");
  const [filterQuery, setFilterQuery] = useState("");
  const hidden = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);
  const visibleMetricColumns = useMemo(
    () =>
      metricColumns.filter(
        (metric) =>
          metric.key !== "session_success" ||
          rows.some((row) => metricValues[row.sessionId]?.[metric.key] !== undefined),
      ),
    [metricColumns, metricValues, rows],
  );

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      return matchesFilter(getSessionRowColumnValue(row, filterColumn), filterQuery);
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
  const allPageRowsSelected =
    pageRows.length > 0 && pageRows.every((row) => selectedRowIds.has(row.sessionId));
  const somePageRowsSelected = pageRows.some((row) => selectedRowIds.has(row.sessionId));

  function toggleRow(rowId: string) {
    const next = new Set(selectedRowIds);
    if (next.has(rowId)) next.delete(rowId);
    else next.add(rowId);
    onSelectionChange?.(next);
  }

  function togglePage() {
    const next = new Set(selectedRowIds);
    if (allPageRowsSelected) pageRows.forEach((row) => next.delete(row.sessionId));
    else pageRows.forEach((row) => next.add(row.sessionId));
    onSelectionChange?.(next);
  }

  const visibleColumnCount = [
    true,
    !hidden.has("sessionId"),
    !hidden.has("traces"),
    !hidden.has("tokens"),
    !hidden.has("duration"),
    !hidden.has("firstMessage"),
    !hidden.has("lastActive"),
    ...visibleMetricColumns.map(() => true),
  ].filter(Boolean).length;

  return (
    <section className="rounded-lg border border-gray-200/80 bg-white">
      <div className="overflow-x-auto">
        <Table
          className="[&_th]:normal-case [&_th]:text-[11px] [&_th]:font-medium [&_th]:tracking-normal [&_th]:text-gray-950/50"
          style={{ minWidth: 1180 + visibleMetricColumns.length * 150 }}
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
                  aria-label="Select all sessions on this page"
                  className="h-4 w-4 rounded border-gray-300 opacity-0 accent-[#534AB7] transition-opacity group-hover:opacity-100 focus:opacity-100"
                />
              </TableHead>
              {!hidden.has("sessionId") ? <TableHead>Session</TableHead> : null}
              {!hidden.has("traces") ? <TableHead>Traces</TableHead> : null}
              {!hidden.has("tokens") ? <TableHead>Tokens</TableHead> : null}
              {!hidden.has("duration") ? <TableHead>Duration</TableHead> : null}
              {!hidden.has("firstMessage") ? <TableHead>First Message</TableHead> : null}
              {!hidden.has("lastActive") ? <TableHead>Last active <span aria-hidden="true">↓</span></TableHead> : null}
              {visibleMetricColumns.map((metric) => (
                <TableHead key={metric.key}>{metric.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>

          <TableBody>
            {pageRows.length > 0 ? (
              pageRows.map((row) => (
                <TableRow
                  key={row.sessionId}
                  className={`group h-11 cursor-pointer border-gray-200/30 hover:bg-gray-50/80 ${
                    activeSessionId === row.sessionId
                      ? "bg-violet-50/90 hover:bg-violet-50"
                      : selectedRowIds.has(row.sessionId)
                        ? "bg-gray-50"
                        : ""
                  }`}
                  onClick={() => onSelectSession?.(row)}
                >
                  <TableCell onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedRowIds.has(row.sessionId)}
                      onChange={() => toggleRow(row.sessionId)}
                      aria-label={`Select session ${row.sessionId}`}
                      className={`h-4 w-4 rounded border-gray-300 accent-[#534AB7] transition-opacity ${selectedRowIds.has(row.sessionId) ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"}`}
                    />
                  </TableCell>
                  {!hidden.has("sessionId") ? (
                    <TableCell className="whitespace-nowrap" title={row.sessionId}>
                      <span className="rounded-md bg-gray-100 px-2 py-1 font-mono text-[11px] text-gray-600">
                        {compactId(row.sessionId)}
                      </span>
                    </TableCell>
                  ) : null}
                  {!hidden.has("traces") ? (
                    <TableCell className="whitespace-nowrap tabular-nums text-gray-500">
                      {row.traces.toLocaleString()}
                    </TableCell>
                  ) : null}
                  {!hidden.has("tokens") ? (
                    <TableCell className="whitespace-nowrap tabular-nums text-gray-500">
                      {row.tokens.toLocaleString()}
                    </TableCell>
                  ) : null}
                  {!hidden.has("duration") ? (
                    <TableCell className="whitespace-nowrap text-gray-800">{formatDuration(row.durationMs)}</TableCell>
                  ) : null}
                  {!hidden.has("firstMessage") ? (
                    <TableCell className="max-w-[460px] text-gray-700" title={row.firstMessage}>
                      <span className={expandCells ? "whitespace-normal" : "block truncate"}>
                        {row.firstMessage}
                      </span>
                    </TableCell>
                  ) : null}
                  {!hidden.has("lastActive") ? (
                    <TableCell className="whitespace-nowrap text-gray-800">
                      {formatLastActive(row.lastActive)}
                    </TableCell>
                  ) : null}
                  {visibleMetricColumns.map((metric) => (
                    <TableCell key={metric.key} className="whitespace-nowrap font-semibold tabular-nums text-gray-800">
                      <MetricResultCell
                        value={metricValues[row.sessionId]?.[metric.key]}
                        subjectInput={row.firstMessage}
                        subjectOutput={{
                          sessionId: row.sessionId,
                          traces: row.traces,
                          tokens: row.tokens,
                          durationMs: row.durationMs,
                          lastActive: row.lastActive,
                        }}
                        feedbackContext={buildMetricFeedbackContext({
                          projectId,
                          streamId,
                          metricKey: metric.key,
                          entityLevel: "session",
                          entityId: row.sessionId,
                          traceId: row.representativeTraceId,
                          value: metricValues[row.sessionId]?.[metric.key],
                        })}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell className="h-24 text-center text-gray-500" colSpan={Math.max(1, visibleColumnCount)}>
                  No session data available for the selected filters.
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
