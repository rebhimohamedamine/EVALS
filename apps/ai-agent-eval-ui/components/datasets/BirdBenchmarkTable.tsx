"use client";

import { Fragment, useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { DatasetExample } from "@/types/evaluation";

type BirdBenchmarkTableProps = {
  datasetName: string;
  examples: DatasetExample[];
};

type BirdDifficulty = "easy" | "medium" | "hard" | "unknown";
type EvaluationStatus = "Pending" | "Passed" | "Failed" | "Reviewed";
type SortKey = "createdAt" | "databaseId" | "difficulty" | "exampleId";
type SortDirection = "asc" | "desc";

type BirdRow = {
  id: string;
  exampleId: string;
  databaseId: string;
  question: string;
  sqlQuery: string;
  difficulty: BirdDifficulty;
  domain: string;
  tablesUsed: string[];
  expectedOutputType: string;
  evaluationStatus: EvaluationStatus;
  tags: string[];
  createdAt: string;
  evidence: string | null;
  validationStatus: string;
  executionMatchResult: string;
  schemaComplexity: string;
  notes: string | null;
};

const PAGE_SIZE = 10;

function toTitleCase(value: string) {
  return value
    .split(/[_-\s]+/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

function getMetadataText(metadata: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function extractEvidence(input: string) {
  const match = input.match(/^\[Evidence:\s*([^\]]+)\]\s*\n*\s*(.*)$/s);
  if (!match) {
    return {
      evidence: null,
      question: input.trim(),
    };
  }

  return {
    evidence: match[1]?.trim() || null,
    question: match[2]?.trim() || input.trim(),
  };
}

function extractTablesFromSql(sql: string) {
  const tables = new Set<string>();
  const pattern = /\b(?:from|join)\s+([`"'[]?[\w.() -]+[`"'\]]?)/gi;

  for (const match of sql.matchAll(pattern)) {
    const raw = match[1]
      ?.replace(/^["'`[]+|["'`\]]+$/g, "")
      .trim();

    if (!raw) {
      continue;
    }

    const normalized = raw.split(/\s+/)[0]?.trim();
    if (normalized) {
      tables.add(normalized);
    }
  }

  return [...tables];
}

function inferOutputType(sql: string) {
  const normalized = sql.toLowerCase();

  if (/\bcount\s*\(|\bavg\s*\(|\bsum\s*\(|\bmin\s*\(|\bmax\s*\(/.test(normalized) && !/\bgroup\s+by\b/.test(normalized)) {
    return "Scalar";
  }

  if (/\blimit\s+1\b/.test(normalized)) {
    return "Single row";
  }

  if (/\bgroup\s+by\b/.test(normalized) || /\border\s+by\b/.test(normalized)) {
    return "Table";
  }

  return "Result set";
}

function getDifficultyBadgeClass(difficulty: BirdDifficulty) {
  switch (difficulty) {
    case "easy":
      return "rounded-full bg-emerald-100 text-emerald-700";
    case "medium":
      return "rounded-full bg-amber-100 text-amber-700";
    case "hard":
      return "rounded-full bg-red-100 text-red-700";
    default:
      return "rounded-full bg-slate-100 text-slate-700";
  }
}

function getStatusBadgeClass(status: EvaluationStatus) {
  switch (status) {
    case "Passed":
      return "rounded-full bg-emerald-100 text-emerald-700";
    case "Failed":
      return "rounded-full bg-red-100 text-red-700";
    case "Reviewed":
      return "rounded-full bg-violet-100 text-violet-700";
    default:
      return "rounded-full bg-slate-100 text-slate-700";
  }
}

function SortArrow({ active, direction }: { active: boolean; direction: SortDirection }) {
  return (
    <span className="inline-flex flex-col leading-none">
      <svg
        viewBox="0 0 10 10"
        className={cn("h-2.5 w-2.5", active && direction === "asc" ? "text-gray-900" : "text-gray-300")}
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M5 2L8 6H2L5 2Z" />
      </svg>
      <svg
        viewBox="0 0 10 10"
        className={cn("-mt-0.5 h-2.5 w-2.5", active && direction === "desc" ? "text-gray-900" : "text-gray-300")}
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M5 8L2 4H8L5 8Z" />
      </svg>
    </span>
  );
}

function normalizeBirdExamples(examples: DatasetExample[]): BirdRow[] {
  return examples.map((example) => {
    const metadata = example.metadata;
    const { evidence, question: parsedQuestion } = extractEvidence(example.input);
    const databaseId = getMetadataText(metadata, ["birdDbId", "dbId"]) ?? "unknown";
    const sqlQuery =
      getMetadataText(metadata, ["birdGoldenSql", "goldenSql"]) ||
      example.goldenOutput ||
      example.groundTruth ||
      "";
    const difficulty = (getMetadataText(metadata, ["birdDifficulty", "difficulty"])?.toLowerCase() as BirdDifficulty) || "unknown";
    const domain = toTitleCase(databaseId);
    const tags = [
      "bird",
      difficulty,
      databaseId,
      getMetadataText(metadata, ["benchmarkId"]),
    ].filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0);

    return {
      id: example.id,
      exampleId: getMetadataText(metadata, ["caseId"]) ?? example.id,
      databaseId,
      question: getMetadataText(metadata, ["birdQuestion"]) ?? parsedQuestion,
      sqlQuery,
      difficulty,
      domain,
      tablesUsed: extractTablesFromSql(sqlQuery),
      expectedOutputType: inferOutputType(sqlQuery),
      evaluationStatus: sqlQuery ? "Reviewed" : "Pending",
      tags,
      createdAt: example.createdAt,
      evidence,
      validationStatus: sqlQuery ? "Validated" : "Missing SQL",
      executionMatchResult: "Not run",
      schemaComplexity: difficulty === "unknown" ? "Unknown" : toTitleCase(difficulty),
      notes: evidence,
    };
  });
}

function SummaryCard({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-[24px] border border-gray-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-gray-900">{value}</p>
      {detail ? <p className="mt-1 text-xs text-gray-500">{detail}</p> : null}
    </div>
  );
}

export function BirdBenchmarkTable({ datasetName, examples }: BirdBenchmarkTableProps) {
  const rows = useMemo(() => normalizeBirdExamples(examples), [examples]);
  const [searchQuery, setSearchQuery] = useState("");
  const [databaseFilter, setDatabaseFilter] = useState("all");
  const [difficultyFilter, setDifficultyFilter] = useState("all");
  const [domainFilter, setDomainFilter] = useState("all");
  const [executionFilter, setExecutionFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("createdAt");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);

  const databaseOptions = useMemo(() => [...new Set(rows.map((row) => row.databaseId))].sort(), [rows]);
  const domainOptions = useMemo(() => [...new Set(rows.map((row) => row.domain))].sort(), [rows]);
  const tagOptions = useMemo(() => [...new Set(rows.flatMap((row) => row.tags))].sort(), [rows]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return rows.filter((row) => {
      const matchesQuery =
        query.length === 0 ||
        row.exampleId.toLowerCase().includes(query) ||
        row.databaseId.toLowerCase().includes(query) ||
        row.question.toLowerCase().includes(query) ||
        row.sqlQuery.toLowerCase().includes(query) ||
        row.tags.join(" ").toLowerCase().includes(query);

      const matchesDatabase = databaseFilter === "all" || row.databaseId === databaseFilter;
      const matchesDifficulty = difficultyFilter === "all" || row.difficulty === difficultyFilter;
      const matchesDomain = domainFilter === "all" || row.domain === domainFilter;
      const matchesExecution = executionFilter === "all" || row.executionMatchResult === executionFilter;
      const matchesTag = tagFilter === "all" || row.tags.includes(tagFilter);

      return matchesQuery && matchesDatabase && matchesDifficulty && matchesDomain && matchesExecution && matchesTag;
    });
  }, [databaseFilter, difficultyFilter, domainFilter, executionFilter, rows, searchQuery, tagFilter]);

  const orderedRows = useMemo(() => {
    return [...filteredRows].sort((left, right) => {
      const factor = sortDirection === "asc" ? 1 : -1;

      if (sortKey === "createdAt") {
        return (Date.parse(left.createdAt) - Date.parse(right.createdAt)) * factor;
      }

      if (sortKey === "difficulty") {
        return left.difficulty.localeCompare(right.difficulty) * factor;
      }

      if (sortKey === "databaseId") {
        return left.databaseId.localeCompare(right.databaseId) * factor;
      }

      return left.exampleId.localeCompare(right.exampleId) * factor;
    });
  }, [filteredRows, sortDirection, sortKey]);

  const totalPages = Math.max(1, Math.ceil(orderedRows.length / PAGE_SIZE));
  const pageRows = orderedRows.slice(pageIndex * PAGE_SIZE, pageIndex * PAGE_SIZE + PAGE_SIZE);

  const difficultyCounts = useMemo(() => {
    return rows.reduce<Record<string, number>>((acc, row) => {
      acc[row.difficulty] = (acc[row.difficulty] ?? 0) + 1;
      return acc;
    }, {});
  }, [rows]);

  const difficultySummary = ["easy", "medium", "hard"]
    .map((difficulty) => `${toTitleCase(difficulty)} ${difficultyCounts[difficulty] ?? 0}`)
    .join(" · ");

  const executionPassRate = useMemo(() => {
    const runnableCount = rows.filter((row) => row.executionMatchResult !== "Not run").length;
    if (runnableCount === 0) {
      return "Not run";
    }

    const passedCount = rows.filter((row) => row.executionMatchResult === "Passed").length;
    return `${Math.round((passedCount / runnableCount) * 100)}%`;
  }, [rows]);

  function toggleSort(nextKey: SortKey) {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "desc" ? "asc" : "desc"));
      return;
    }

    setSortKey(nextKey);
    setSortDirection("desc");
  }

  function toggleSelection(rowId: string) {
    setSelectedIds((current) =>
      current.includes(rowId) ? current.filter((id) => id !== rowId) : [...current, rowId],
    );
  }

  function toggleExpanded(rowId: string) {
    setExpandedIds((current) =>
      current.includes(rowId) ? current.filter((id) => id !== rowId) : [...current, rowId],
    );
  }

  useEffect(() => {
    setPageIndex(0);
  }, [searchQuery, databaseFilter, difficultyFilter, domainFilter, executionFilter, tagFilter]);

  useEffect(() => {
    if (pageIndex > totalPages - 1) {
      setPageIndex(Math.max(0, totalPages - 1));
    }
  }, [pageIndex, totalPages]);

  return (
    <div className="space-y-5">
      <section className="grid gap-4 lg:grid-cols-4">
        <SummaryCard label="Total examples" value={rows.length.toLocaleString()} detail={datasetName} />
        <SummaryCard
          label="Databases"
          value={new Set(rows.map((row) => row.databaseId)).size.toLocaleString()}
          detail="Unique benchmark databases"
        />
        <SummaryCard label="Difficulty distribution" value={difficultySummary} detail="Across the loaded BIRD slice" />
        <SummaryCard label="Execution pass rate" value={executionPassRate} detail="Execution results are not available yet" />
      </section>

      <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">BIRD benchmark examples</h2>
              <p className="mt-1 text-sm text-gray-600">
                Search, filter, and inspect benchmark examples before batch evaluation.
              </p>
            </div>
            <div className="inline-flex items-center rounded-full bg-violet-50 px-4 py-2 text-sm font-medium text-violet-700">
              {selectedIds.length} selected
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.4fr)_repeat(5,minmax(0,1fr))]">
            <input
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setPageIndex(0);
              }}
              placeholder="Search example id, question, SQL, tags"
              className="h-11 rounded-2xl border border-gray-200 bg-white px-4 text-sm text-gray-700 outline-none transition focus:border-violet-300"
            />
            <select
              value={databaseFilter}
              onChange={(event) => {
                setDatabaseFilter(event.target.value);
                setPageIndex(0);
              }}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
            >
              <option value="all">All databases</option>
              {databaseOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select
              value={difficultyFilter}
              onChange={(event) => {
                setDifficultyFilter(event.target.value);
                setPageIndex(0);
              }}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
            >
              <option value="all">All difficulty</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
              <option value="unknown">Unknown</option>
            </select>
            <select
              value={domainFilter}
              onChange={(event) => {
                setDomainFilter(event.target.value);
                setPageIndex(0);
              }}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
            >
              <option value="all">All domains</option>
              {domainOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select
              value={executionFilter}
              onChange={(event) => {
                setExecutionFilter(event.target.value);
                setPageIndex(0);
              }}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
            >
              <option value="all">All execution</option>
              <option value="Not run">Not run</option>
              <option value="Passed">Passed</option>
              <option value="Failed">Failed</option>
            </select>
            <select
              value={tagFilter}
              onChange={(event) => {
                setTagFilter(event.target.value);
                setPageIndex(0);
              }}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none transition focus:border-violet-300"
            >
              <option value="all">All tags</option>
              {tagOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-[28px] border border-gray-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-[1560px] w-full border-separate border-spacing-0 text-sm">
            <thead className="bg-[#fbfbfd]">
              <tr>
                <th className="border-b border-gray-200 px-4 py-4 text-left">
                  <input
                    type="checkbox"
                    checked={pageRows.length > 0 && pageRows.every((row) => selectedIds.includes(row.id))}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setSelectedIds((current) => [...new Set([...current, ...pageRows.map((row) => row.id)])]);
                        return;
                      }

                      setSelectedIds((current) => current.filter((id) => !pageRows.some((row) => row.id === id)));
                    }}
                    className="h-4 w-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500"
                  />
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  <button type="button" onClick={() => toggleSort("exampleId")} className="inline-flex items-center gap-2">
                    <span>Example ID</span>
                    <SortArrow active={sortKey === "exampleId"} direction={sortDirection} />
                  </button>
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  <button type="button" onClick={() => toggleSort("databaseId")} className="inline-flex items-center gap-2">
                    <span>Database ID</span>
                    <SortArrow active={sortKey === "databaseId"} direction={sortDirection} />
                  </button>
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Question
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  SQL Query
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  <button type="button" onClick={() => toggleSort("difficulty")} className="inline-flex items-center gap-2">
                    <span>Difficulty</span>
                    <SortArrow active={sortKey === "difficulty"} direction={sortDirection} />
                  </button>
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Domain
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Tables Used
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Expected Output
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Evaluation Status
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Tags
                </th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  <button type="button" onClick={() => toggleSort("createdAt")} className="inline-flex items-center gap-2">
                    <span>Created At</span>
                    <SortArrow active={sortKey === "createdAt"} direction={sortDirection} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length > 0 ? (
                pageRows.map((row) => {
                  const isExpanded = expandedIds.includes(row.id);
                  const isSelected = selectedIds.includes(row.id);

                  return (
                    <Fragment key={row.id}>
                      <tr
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-[#fafafe]",
                          isExpanded ? "bg-violet-50/40" : "",
                        )}
                        onClick={() => toggleExpanded(row.id)}
                      >
                        <td className="border-b border-gray-100 px-4 py-4" onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelection(row.id)}
                            className="h-4 w-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500"
                          />
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4 font-medium text-gray-900">
                          <div className="max-w-[180px] truncate" title={row.exampleId}>
                            {row.exampleId}
                          </div>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{row.databaseId}</td>
                        <td className="border-b border-gray-100 px-4 py-4">
                          <div className="max-w-[300px] truncate text-gray-800" title={row.question}>
                            {row.question}
                          </div>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4">
                          <code className="block max-w-[340px] truncate rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">
                            {row.sqlQuery}
                          </code>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4">
                          <Badge className={getDifficultyBadgeClass(row.difficulty)}>
                            {toTitleCase(row.difficulty)}
                          </Badge>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{row.domain}</td>
                        <td className="border-b border-gray-100 px-4 py-4">
                          <div className="flex max-w-[180px] flex-wrap gap-1">
                            {row.tablesUsed.length > 0 ? (
                              row.tablesUsed.map((table) => (
                                <Badge key={table} className="rounded-full bg-gray-100 text-gray-700">
                                  {table}
                                </Badge>
                              ))
                            ) : (
                              <span className="text-gray-500">-</span>
                            )}
                          </div>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{row.expectedOutputType}</td>
                        <td className="border-b border-gray-100 px-4 py-4">
                          <Badge className={getStatusBadgeClass(row.evaluationStatus)}>{row.evaluationStatus}</Badge>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4">
                          <div className="flex max-w-[220px] flex-wrap gap-1">
                            {row.tags.map((tag) => (
                              <Badge key={tag} className="rounded-full bg-gray-100 text-gray-700">
                                {tag}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td className="border-b border-gray-100 px-4 py-4 whitespace-nowrap text-gray-600">
                          {formatTimestamp(row.createdAt)}
                        </td>
                      </tr>
                      {isExpanded ? (
                        <tr className="bg-[#fcfcff]">
                          <td colSpan={12} className="border-b border-gray-100 px-5 py-5">
                            <div className="grid gap-4 xl:grid-cols-[1.2fr_1fr]">
                              <div className="space-y-4">
                                <div className="rounded-2xl border border-gray-200 bg-white p-4">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Question</p>
                                  <p className="mt-3 text-sm leading-6 text-gray-900">{row.question}</p>
                                </div>
                                <div className="rounded-2xl border border-gray-200 bg-white p-4">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Golden SQL</p>
                                  <pre className="mt-3 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-gray-50 p-4 font-mono text-xs leading-6 text-gray-800">
                                    {row.sqlQuery || "No SQL available"}
                                  </pre>
                                </div>
                              </div>
                              <div className="space-y-4">
                                <div className="rounded-2xl border border-gray-200 bg-white p-4">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Benchmark metadata</p>
                                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Validation status</p>
                                      <p className="mt-1 text-sm text-gray-900">{row.validationStatus}</p>
                                    </div>
                                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Execution match</p>
                                      <p className="mt-1 text-sm text-gray-900">{row.executionMatchResult}</p>
                                    </div>
                                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Schema complexity</p>
                                      <p className="mt-1 text-sm text-gray-900">{row.schemaComplexity}</p>
                                    </div>
                                    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Expected output</p>
                                      <p className="mt-1 text-sm text-gray-900">{row.expectedOutputType}</p>
                                    </div>
                                  </div>
                                </div>
                                <div className="rounded-2xl border border-gray-200 bg-white p-4">
                                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Evidence / context</p>
                                  <p className="mt-3 text-sm leading-6 text-gray-700">{row.evidence || "No additional evidence provided."}</p>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={12} className="px-5 py-12 text-center text-sm text-gray-500">
                    No benchmark examples match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-gray-200 px-5 py-4">
          <p className="text-sm text-gray-500">
            Page {pageIndex + 1} of {totalPages}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPageIndex((current) => Math.max(0, current - 1))}
              disabled={pageIndex === 0}
              className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              onClick={() => setPageIndex((current) => Math.min(totalPages - 1, current + 1))}
              disabled={pageIndex >= totalPages - 1}
              className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
