"use client";

import { Fragment, useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/ui/SectionCard";
import { fetchConversationRunDetail } from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type { ConversationRunDetail } from "@/types/evaluation-run-series";
import {
  formatDate,
  formatDuration,
  formatLatency,
  formatPercent,
  scoreTextTone,
} from "@/components/test-runs/benchmark-detail/format";
import { MetricScoresTable } from "@/components/test-runs/benchmark-detail/MetricScoresTable";
import { RunMetricsBreakdown } from "./RunMetricsBreakdown";
import { exportConversationCasesToCsv } from "./csv-export";

type MultiTurnRunDetailProps = {
  runId: string;
  onBack: () => void;
};

type CardTone = "neutral" | "success" | "error";

const VALUE_CLASSES: Record<CardTone, string> = {
  neutral: "text-text-primary",
  success: "text-success",
  error: "text-error",
};

function SummaryCards({ detail }: { detail: ConversationRunDetail }) {
  const cards: Array<{ label: string; value: string; tone: CardTone }> = [
    { label: "Total Cases", value: detail.summary.totalCases.toLocaleString(), tone: "neutral" },
    { label: "Passed", value: detail.summary.passedCases.toLocaleString(), tone: "success" },
    { label: "Failed", value: detail.summary.failedCases.toLocaleString(), tone: "error" },
    { label: "Pass Rate", value: formatPercent(detail.summary.passRate), tone: "neutral" },
    { label: "Avg Score", value: formatPercent(detail.summary.avgScore), tone: "neutral" },
  ];

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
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

export function MultiTurnRunDetail({ runId, onBack }: MultiTurnRunDetailProps) {
  const [detail, setDetail] = useState<ConversationRunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [hoveredMetricKey, setHoveredMetricKey] = useState<string | null>(null);
  const [resultFilter, setResultFilter] = useState<"all" | "pass" | "fail">("all");
  const [caseSearch, setCaseSearch] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetchConversationRunDetail(runId, controller.signal)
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
      fetchConversationRunDetail(runId, controller.signal)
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
    if (!query) return true;
    return item.turns.some(
      (turn) =>
        turn.userMessage.toLowerCase().includes(query) ||
        turn.agentResponse.toLowerCase().includes(query),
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
            Multi-turn evaluation · agent {detail.run.agentVersion}
          </p>
          {!detail.run.isComplete ? (
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-warn">
              <span className="h-1.5 w-1.5 rounded-full bg-warn" />
              In progress ({detail.run.status}) — {detail.run.completedCases}/{detail.run.datasetSize}{" "}
              cases scored
            </div>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-3">
            {(
              [
                ["Run date", formatDate(detail.run.createdAt)],
                ["Total cases", detail.summary.totalCases.toLocaleString()],
                ["Duration", formatDuration(detail.run.createdAt, detail.run.completedAt)],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">
                  {label}
                </p>
                <p className="mt-0.5 text-[13px] font-semibold text-text-primary">{value}</p>
              </div>
            ))}
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            exportConversationCasesToCsv(cases, `${detail.run.datasetName}-conversations.csv`)
          }
        >
          <Download className="mr-1.5 h-3.5 w-3.5" />
          Export
        </Button>
      </div>

      <SummaryCards detail={detail} />

      <SectionCard
        title="Metric averages"
        description="Mean conversation-level score and pass rate across all scored cases"
      >
        <RunMetricsBreakdown metrics={detail.metrics} />
      </SectionCard>

      <SectionCard
        title="Test cases"
        description={`${detail.summary.totalCases} total · click a row for the full conversation transcript`}
        bodyClassName="p-0"
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 sm:px-6">
          <select
            value={resultFilter}
            onChange={(event) => setResultFilter(event.target.value as "all" | "pass" | "fail")}
            className="h-9 rounded-control border border-border bg-surface px-2 text-sm"
          >
            <option value="all">All results</option>
            <option value="pass">Passed</option>
            <option value="fail">Failed</option>
          </select>
          <input
            value={caseSearch}
            onChange={(event) => setCaseSearch(event.target.value)}
            placeholder="Search conversations…"
            className="h-9 rounded-control border border-border px-3 text-sm"
          />
        </div>
        <div className="max-h-[640px] overflow-auto">
          <table className="w-full table-fixed text-[13px]">
            <thead className="sticky top-0 z-10 border-b border-border bg-surface text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
              <tr>
                <th className="w-12 px-2 py-3">#</th>
                <th className="min-w-[260px] px-3 py-3">Opening message</th>
                <th className="w-[72px] px-2 py-3">Turns</th>
                <th className="w-[90px] px-2 py-3">Status</th>
                <th className="w-[96px] px-2 py-3">Score</th>
                <th className="w-10 px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {cases.map((item, rowIndex) => {
                const opening = item.turns[0]?.userMessage ?? "";
                return (
                  <Fragment key={item.id}>
                    <tr
                      onClick={() =>
                        setExpandedCase((current) => (current === item.id ? null : item.id))
                      }
                      className={cn(
                        "cursor-pointer border-l-4 border-t border-border border-l-transparent transition-colors hover:bg-accent-soft/50",
                        rowIndex % 2 === 1 && "bg-background/60",
                        expandedCase === item.id && "border-l-accent bg-accent-soft hover:bg-accent-soft",
                      )}
                    >
                      <td className="px-2 py-4 font-mono text-text-tertiary">
                        {String(item.index).padStart(3, "0")}
                      </td>
                      <td className="px-3 py-4 font-medium text-text-primary">
                        <span className="block truncate" title={opening}>
                          {opening}
                        </span>
                      </td>
                      <td className="px-2 py-4 text-text-secondary">{item.turns.length}</td>
                      <td className="px-2 py-4">
                        <span
                          className={cn(
                            "rounded-full px-2.5 py-1 text-xs font-semibold",
                            item.passed ? "bg-success-soft text-success" : "bg-error-soft text-error",
                          )}
                        >
                          {item.passed ? "PASS" : "FAIL"}
                        </span>
                      </td>
                      <td className={cn("px-2 py-4 font-semibold", scoreTextTone(item.overallScore))}>
                        {formatPercent(item.overallScore)}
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
                        <td colSpan={6} className="p-5">
                          <div className="space-y-5">
                            {item.turns.map((turn) => (
                              <div
                                key={turn.turnIndex}
                                className="grid grid-cols-1 gap-4 rounded-card border border-border bg-surface p-4 xl:grid-cols-[60fr_40fr]"
                              >
                                <div className="min-w-0 space-y-3">
                                  <p className="text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                                    Turn {turn.turnIndex + 1}
                                    {typeof turn.durationMs === "number"
                                      ? ` · ${formatLatency(turn.durationMs)}`
                                      : ""}
                                  </p>
                                  <div>
                                    <p className="text-xs font-medium text-text-tertiary">User</p>
                                    <p className="mt-1 whitespace-pre-wrap text-[13px] text-text-secondary">
                                      {turn.userMessage || "—"}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-xs font-medium text-text-tertiary">
                                      Agent response
                                    </p>
                                    <p className="mt-1 whitespace-pre-wrap text-[13px] text-text-primary">
                                      {turn.agentResponse || "—"}
                                    </p>
                                  </div>
                                  <div>
                                    <p className="text-xs font-medium text-text-tertiary">
                                      Golden response
                                    </p>
                                    <p className="mt-1 whitespace-pre-wrap text-[13px] text-text-secondary">
                                      {turn.goldenResponse || "—"}
                                    </p>
                                  </div>
                                  {turn.error ? (
                                    <p className="text-xs text-error">Error: {turn.error}</p>
                                  ) : null}
                                </div>
                                <div className="min-w-0 space-y-2">
                                  <p className="text-xs font-medium text-text-tertiary">
                                    Turn score: {formatPercent(turn.turnScore)}
                                  </p>
                                  <MetricScoresTable
                                    metrics={turn.turnMetrics}
                                    hoveredMetricKey={hoveredMetricKey}
                                    onHoverMetric={setHoveredMetricKey}
                                  />
                                </div>
                              </div>
                            ))}
                            <div>
                              <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                                Conversation-level metrics
                              </p>
                              <MetricScoresTable
                                metrics={item.conversationMetrics}
                                hoveredMetricKey={hoveredMetricKey}
                                onHoverMetric={setHoveredMetricKey}
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {cases.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center">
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
    </div>
  );
}
