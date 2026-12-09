"use client";

import { Fragment, useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, DatabaseZap, Download } from "lucide-react";

import { AddCasesToDatasetDialog } from "@/components/test-runs/AddCasesToDatasetDialog";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/ui/SectionCard";
import { fetchEvaluationRunDetail } from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type { EvaluationRunDetail } from "@/types/evaluation-run-series";
import {
  formatDate,
  formatDuration,
  formatLatency,
  formatPercent,
  scoreTextTone,
} from "@/components/test-runs/benchmark-detail/format";
import { MetricScoresTable } from "@/components/test-runs/benchmark-detail/MetricScoresTable";
import { RunMetricsBreakdown } from "./RunMetricsBreakdown";
import { exportEvaluationCasesToCsv } from "./csv-export";

type SingleTurnRunDetailProps = {
  projectId: string;
  runId: string;
  onBack: () => void;
};

type CardTone = "neutral" | "success" | "error";

const VALUE_CLASSES: Record<CardTone, string> = {
  neutral: "text-text-primary",
  success: "text-success",
  error: "text-error",
};

function SummaryCards({ detail }: { detail: EvaluationRunDetail }) {
  const cards: Array<{ label: string; value: string; tone: CardTone }> = [
    {
      label: "Total Cases",
      value: detail.summary.totalCases.toLocaleString(),
      tone: "neutral",
    },
    {
      label: "Passed",
      value: detail.summary.passedCases.toLocaleString(),
      tone: "success",
    },
    {
      label: "Failed",
      value: detail.summary.failedCases.toLocaleString(),
      tone: "error",
    },
    {
      label: "Pass Rate",
      value: formatPercent(detail.summary.passRate),
      tone: "neutral",
    },
    {
      label: "Avg Score",
      value: formatPercent(detail.summary.avgScore),
      tone: "neutral",
    },
    {
      label: "Avg Latency",
      value: formatLatency(detail.summary.avgLatencyMs),
      tone: "neutral",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
      {cards.map((card) => (
        <div
          key={card.label}
          className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5"
        >
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">
            {card.label}
          </p>
          <p
            className={cn(
              "font-heading text-[22px] font-bold leading-none tabular-nums",
              VALUE_CLASSES[card.tone],
            )}
          >
            {card.value}
          </p>
        </div>
      ))}
    </div>
  );
}

export function SingleTurnRunDetail({
  projectId,
  runId,
  onBack,
}: SingleTurnRunDetailProps) {
  const [detail, setDetail] = useState<EvaluationRunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [hoveredMetricKey, setHoveredMetricKey] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState<"all" | "pass" | "fail">(
    "all",
  );
  const [caseSearch, setCaseSearch] = useState("");
  const [selectedExampleIds, setSelectedExampleIds] = useState<Set<string>>(
    new Set(),
  );
  const [addToDatasetOpen, setAddToDatasetOpen] = useState(false);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetchEvaluationRunDetail(runId, controller.signal)
      .then((result) => {
        setDetail(result);
        setError(null);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError("Could not load this test run.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [runId]);

  const isComplete = detail?.run.isComplete ?? true;
  useEffect(() => {
    if (isComplete) return;
    const controller = new AbortController();
    const id = window.setInterval(() => {
      fetchEvaluationRunDetail(runId, controller.signal)
        .then(setDetail)
        .catch(() => undefined);
    }, 3000);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [isComplete, runId]);

  if (loading && !detail) {
    return (
      <section className="flex min-h-72 items-center justify-center rounded-card border border-border bg-surface text-sm text-text-secondary">
        Loading test run…
      </section>
    );
  }

  if (error || !detail) {
    return (
      <section className="rounded-card border border-border bg-surface p-8 text-center">
        <p className="text-sm text-text-secondary">
          {error ?? "Test run details are unavailable."}
        </p>
        <Button variant="outline" className="mt-4" onClick={onBack}>
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          Back to test runs
        </Button>
      </section>
    );
  }

  const cases = detail.cases.filter((item) => {
    if (resultFilter === "pass" && !item.passed) return false;
    if (resultFilter === "fail" && item.passed) return false;
    const query = caseSearch.trim().toLowerCase();
    return (
      !query ||
      item.input.toLowerCase().includes(query) ||
      item.agentOutput.toLowerCase().includes(query)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-text-tertiary hover:text-accent hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All test runs
          </button>
          <h1 className="mt-2 font-heading text-2xl font-bold leading-tight text-text-primary">
            {detail.run.datasetName}
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            Single-turn evaluation · agent {detail.run.agentVersion}
          </p>
          {!detail.run.isComplete ? (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-warn">
              <span className="h-1.5 w-1.5 rounded-full bg-warn" />
              In progress ({detail.run.status}) — {detail.run.completedCases}/
              {detail.run.datasetSize} cases scored
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-3">
            {(
              [
                ["Run date", formatDate(detail.run.createdAt)],
                ["Total cases", detail.summary.totalCases.toLocaleString()],
                [
                  "Duration",
                  formatDuration(detail.run.createdAt, detail.run.completedAt),
                ],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">
                  {label}
                </p>
                <p className="mt-0.5 text-[13px] font-semibold text-text-primary">
                  {value}
                </p>
              </div>
            ))}
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            exportEvaluationCasesToCsv(
              cases,
              `${detail.run.datasetName}-cases.csv`,
            )
          }
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          Export
        </Button>
      </div>

      <SummaryCards detail={detail} />

      <SectionCard
        title="Metric averages"
        description="Mean score and pass rate across all scored cases"
      >
        <RunMetricsBreakdown metrics={detail.metrics} />
      </SectionCard>

      <SectionCard
        title="Test cases"
        description={`${detail.summary.totalCases} total · click a row for input, output, and metric detail`}
        bodyClassName="p-0"
        action={
          <Button
            variant="outline"
            size="sm"
            disabled={selectedExampleIds.size === 0}
            onClick={() => setAddToDatasetOpen(true)}
            data-test="add-selected-to-dataset"
          >
            <DatabaseZap className="mr-1.5 h-3.5 w-3.5" />
            Add to dataset
            {selectedExampleIds.size > 0 ? ` (${selectedExampleIds.size})` : ""}
          </Button>
        }
      >
        {addedNotice ? (
          <p
            className="border-b border-border bg-success-soft px-5 py-2 text-[12.5px] text-success sm:px-6"
            data-test="add-to-dataset-notice"
          >
            {addedNotice}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 sm:px-6">
          <select
            value={resultFilter}
            onChange={(event) =>
              setResultFilter(event.target.value as "all" | "pass" | "fail")
            }
            className="h-9 rounded-control border border-border bg-surface px-2 text-sm"
          >
            <option value="all">All results</option>
            <option value="pass">Passed</option>
            <option value="fail">Failed</option>
          </select>
          <input
            value={caseSearch}
            onChange={(event) => setCaseSearch(event.target.value)}
            placeholder="Search cases…"
            className="h-9 rounded-control border border-border px-3 text-sm"
          />
        </div>
        <div className="max-h-[640px] overflow-auto">
          <table className="w-full table-fixed text-[13px]">
            <thead className="sticky top-0 z-10 border-b border-border bg-surface text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
              <tr>
                <th className="w-8 px-2 py-3">
                  <input
                    type="checkbox"
                    aria-label="Select all visible cases"
                    checked={
                      cases.length > 0 &&
                      cases.every((item) =>
                        selectedExampleIds.has(item.exampleId),
                      )
                    }
                    onChange={() => {
                      const allSelected =
                        cases.length > 0 &&
                        cases.every((item) =>
                          selectedExampleIds.has(item.exampleId),
                        );
                      setSelectedExampleIds(
                        allSelected
                          ? new Set()
                          : new Set(cases.map((item) => item.exampleId)),
                      );
                    }}
                  />
                </th>
                <th className="w-12 px-2 py-3">#</th>
                <th className="min-w-[260px] px-3 py-3">Input</th>
                <th className="w-[90px] px-2 py-3">Status</th>
                <th className="w-[96px] px-2 py-3">Score</th>
                <th className="w-[88px] px-2 py-3">Latency</th>
                <th className="w-10 px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {cases.map((item, rowIndex) => (
                <Fragment key={item.id}>
                  <tr
                    onClick={() =>
                      setExpandedCase((current) =>
                        current === item.id ? null : item.id,
                      )
                    }
                    className={cn(
                      "cursor-pointer border-l-4 border-t border-border border-l-transparent transition-colors hover:bg-accent-soft/50",
                      rowIndex % 2 === 1 && "bg-background/60",
                      expandedCase === item.id &&
                        "border-l-accent bg-accent-soft hover:bg-accent-soft",
                    )}
                  >
                    <td
                      className="px-2 py-4"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Select case ${item.index}`}
                        checked={selectedExampleIds.has(item.exampleId)}
                        onChange={() =>
                          setSelectedExampleIds((current) => {
                            const next = new Set(current);
                            if (next.has(item.exampleId))
                              next.delete(item.exampleId);
                            else next.add(item.exampleId);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td className="px-2 py-4 font-mono text-text-tertiary">
                      {String(item.index).padStart(3, "0")}
                    </td>
                    <td className="px-3 py-4 font-medium text-text-primary">
                      <span className="block truncate" title={item.input}>
                        {item.input}
                      </span>
                    </td>
                    <td className="px-2 py-4">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-1 text-xs font-semibold",
                          item.passed
                            ? "bg-success-soft text-success"
                            : "bg-error-soft text-error",
                        )}
                      >
                        {item.passed ? "PASS" : "FAIL"}
                      </span>
                    </td>
                    <td
                      className={cn(
                        "px-2 py-4 font-semibold",
                        scoreTextTone(item.score),
                      )}
                    >
                      {formatPercent(item.score)}
                    </td>
                    <td className="px-2 py-4 text-text-secondary">
                      {formatLatency(item.latencyMs)}
                    </td>
                    <td className="px-2 py-4 text-text-tertiary">
                      <ChevronRight
                        className={cn(
                          "h-4 w-4 transition-transform",
                          expandedCase === item.id && "rotate-90",
                        )}
                      />
                    </td>
                  </tr>
                  {expandedCase === item.id ? (
                    <tr className="border-t border-border bg-accent-soft/40">
                      <td colSpan={7} className="p-5">
                        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[60fr_40fr]">
                          <div className="min-w-0 space-y-4">
                            <div>
                              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                                Input
                              </p>
                              <p className="mt-2 whitespace-pre-wrap text-[13px] text-text-secondary">
                                {item.input || "—"}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                                Ground truth
                              </p>
                              <p className="mt-2 whitespace-pre-wrap text-[13px] text-text-secondary">
                                {item.groundTruth || "—"}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                                Agent output
                              </p>
                              <p className="mt-2 whitespace-pre-wrap text-[13px] text-text-primary">
                                {item.agentOutput || "—"}
                              </p>
                            </div>
                          </div>
                          <div className="min-w-0 space-y-4">
                            <MetricScoresTable
                              metrics={item.metrics}
                              hoveredMetricKey={hoveredMetricKey}
                              onHoverMetric={setHoveredMetricKey}
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
              {cases.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center">
                    <p className="text-sm text-text-secondary">
                      No test cases match the current filters.
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </SectionCard>

      {addToDatasetOpen ? (
        <AddCasesToDatasetDialog
          projectId={projectId}
          targets={[{ runId, exampleIds: Array.from(selectedExampleIds) }]}
          summary={`${selectedExampleIds.size} selected case${selectedExampleIds.size === 1 ? "" : "s"}`}
          onClose={() => setAddToDatasetOpen(false)}
          onAdded={({ datasetName, count }) => {
            setAddToDatasetOpen(false);
            setSelectedExampleIds(new Set());
            setAddedNotice(
              `Added ${count} case${count === 1 ? "" : "s"} to dataset "${datasetName}".`,
            );
          }}
        />
      ) : null}
    </div>
  );
}
