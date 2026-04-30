"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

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

  return new Date(parsed).toLocaleString();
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

export function SessionsTable({ rows, projectId, streamId: _streamId, hiddenColumns = [] }: SessionsTableProps) {
  const router = useRouter();
  const [pageIndex, setPageIndex] = useState(0);
  const [filterColumn, setFilterColumn] = useState<SessionFilterColumn>("all");
  const [filterQuery, setFilterQuery] = useState("");
  const hidden = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);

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

  const visibleColumnCount = [
    !hidden.has("sessionId"),
    !hidden.has("traces"),
    !hidden.has("tokens"),
    !hidden.has("duration"),
    !hidden.has("firstMessage"),
    !hidden.has("lastActive"),
  ].filter(Boolean).length;

  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="space-y-3 border-b border-gray-200 px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Sessions</h2>
          <p className="text-xs text-gray-500">Each row is a conversation session.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterColumn}
            onChange={(event) => setFilterColumn(event.target.value as SessionFilterColumn)}
            className="h-9 min-w-[180px] rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700"
          >
            <option value="all">All columns</option>
            <option value="sessionId">Session</option>
            <option value="traces">Traces</option>
            <option value="tokens">Tokens</option>
            <option value="duration">Duration</option>
            <option value="firstMessage">First message</option>
            <option value="lastActive">Last active</option>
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
        <Table className="min-w-[1180px]">
          <TableHeader>
            <TableRow className="hover:bg-white">
              {!hidden.has("sessionId") ? <TableHead>Session</TableHead> : null}
              {!hidden.has("traces") ? <TableHead>Traces</TableHead> : null}
              {!hidden.has("tokens") ? <TableHead>Tokens</TableHead> : null}
              {!hidden.has("duration") ? <TableHead>Duration</TableHead> : null}
              {!hidden.has("firstMessage") ? <TableHead>First Message</TableHead> : null}
              {!hidden.has("lastActive") ? <TableHead>Last Active</TableHead> : null}
            </TableRow>
          </TableHeader>

          <TableBody>
            {pageRows.length > 0 ? (
              pageRows.map((row) => (
                <TableRow
                  key={row.sessionId}
                  className="cursor-pointer"
                  onClick={() =>
                    router.push(
                      `/dashboard/projects/${projectId}/traces/${row.representativeTraceId}?focus=session&sessionId=${encodeURIComponent(row.sessionId)}`,
                    )
                  }
                >
                  {!hidden.has("sessionId") ? (
                    <TableCell className="whitespace-nowrap font-medium text-gray-800" title={row.sessionId}>
                      {truncateText(row.sessionId, 36)}
                    </TableCell>
                  ) : null}
                  {!hidden.has("traces") ? (
                    <TableCell className="whitespace-nowrap font-medium tabular-nums text-gray-800">
                      {row.traces.toLocaleString()}
                    </TableCell>
                  ) : null}
                  {!hidden.has("tokens") ? (
                    <TableCell className="whitespace-nowrap font-medium tabular-nums text-gray-800">
                      {row.tokens.toLocaleString()}
                    </TableCell>
                  ) : null}
                  {!hidden.has("duration") ? (
                    <TableCell className="whitespace-nowrap text-gray-800">{formatDuration(row.durationMs)}</TableCell>
                  ) : null}
                  {!hidden.has("firstMessage") ? (
                    <TableCell className="max-w-[460px] text-gray-700" title={row.firstMessage}>
                      {truncateText(row.firstMessage)}
                    </TableCell>
                  ) : null}
                  {!hidden.has("lastActive") ? (
                    <TableCell className="whitespace-nowrap text-gray-800">
                      {formatLastActive(row.lastActive)}
                    </TableCell>
                  ) : null}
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
