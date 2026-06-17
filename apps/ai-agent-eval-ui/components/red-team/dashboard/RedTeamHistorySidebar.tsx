"use client";

import { ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import type { DashboardRun } from "@/types/red-team-dashboard";

import { ScenarioStatusIcon } from "./RedTeamScenarioColumn";

type RedTeamHistorySidebarProps = {
  runs: DashboardRun[];
  activeRunId: string;
  focusedScenarioId: string | null;
  expandedRunIds: Set<string>;
  onSelectRun: (runId: string) => void;
  onToggleRunExpanded: (runId: string) => void;
  onFocusScenario: (runId: string, scenarioId: string) => void;
};

function formatRunTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function runStatusDot(status: DashboardRun["status"]): string {
  switch (status) {
    case "running":
      return "bg-[rgb(var(--status-probing-border))]";
    case "completed":
      return "bg-[rgb(var(--status-passed-border))]";
    default:
      return "bg-[rgb(var(--status-queued-text))]";
  }
}

export function RedTeamHistorySidebar({
  runs,
  activeRunId,
  focusedScenarioId,
  expandedRunIds,
  onSelectRun,
  onToggleRunExpanded,
  onFocusScenario,
}: RedTeamHistorySidebarProps) {
  return (
    <aside
      className="flex w-full shrink-0 flex-col border-[rgb(var(--rt-border))] bg-[rgb(var(--rt-surface))] lg:w-[var(--rt-sidebar-width)] lg:border-r"
      aria-label="Run history"
    >
      <div className="border-b border-[rgb(var(--rt-border))] px-4 py-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[rgb(var(--rt-muted))]">
          History
        </h2>
      </div>

      <div className="max-h-[40vh] overflow-y-auto lg:max-h-none lg:flex-1">
        {runs.map((run) => {
          const expanded = expandedRunIds.has(run.id);
          const isActiveRun = run.id === activeRunId;

          return (
            <div
              key={run.id}
              className="border-b border-[rgb(var(--rt-border))] last:border-b-0"
            >
              <button
                type="button"
                onClick={() => {
                  onSelectRun(run.id);
                  onToggleRunExpanded(run.id);
                }}
                className={cn(
                  "flex w-full items-start gap-2 px-4 py-3 text-left transition-colors hover:bg-[rgb(var(--rt-muted)/0.06)]",
                  isActiveRun && "bg-[rgb(var(--rt-muted)/0.08)]",
                )}
              >
                <span
                  className={cn(
                    "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                    runStatusDot(run.status),
                  )}
                  aria-hidden
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1">
                    <span className="text-[calc(13px*var(--rt-font-scale))] font-semibold text-[rgb(var(--rt-foreground))]">
                      {run.label}
                    </span>
                    {expanded ? (
                      <ChevronDown className="h-4 w-4 text-[rgb(var(--rt-muted))]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[rgb(var(--rt-muted))]" />
                    )}
                  </span>
                  <span className="mt-0.5 block text-[calc(11px*var(--rt-font-scale))] text-[rgb(var(--rt-muted))]">
                    {formatRunTime(run.startedAt)}
                  </span>
                  <span className="mt-1 block text-[calc(11px*var(--rt-font-scale))] text-[rgb(var(--rt-muted))]">
                    {run.progress}
                  </span>
                </span>
              </button>

              {expanded ? (
                <nav className="pb-2" aria-label={`${run.label} scenarios`}>
                  {run.scenarios.map((scenario) => {
                    const focused =
                      isActiveRun && focusedScenarioId === scenario.id;

                    return (
                      <button
                        key={scenario.id}
                        type="button"
                        onClick={() => onFocusScenario(run.id, scenario.id)}
                        className={cn(
                          "flex w-full items-start gap-2 border-l-2 border-transparent py-2 pl-6 pr-4 text-left transition-colors hover:bg-[rgb(var(--rt-muted)/0.05)]",
                          focused &&
                            "border-[rgb(var(--status-probing-border))] bg-[rgb(var(--status-probing-bg)/0.5)]",
                        )}
                      >
                        <ScenarioStatusIcon
                          status={scenario.status}
                          className="mt-0.5"
                        />
                        <span className="min-w-0">
                          <span className="block text-[calc(12px*var(--rt-font-scale))] font-semibold text-[rgb(var(--rt-foreground))]">
                            {scenario.title}
                          </span>
                          <span className="mt-0.5 block truncate text-[calc(11px*var(--rt-font-scale))] text-[rgb(var(--rt-muted))]">
                            {scenario.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </nav>
              ) : null}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
