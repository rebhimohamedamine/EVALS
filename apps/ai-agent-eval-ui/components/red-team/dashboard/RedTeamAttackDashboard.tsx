"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Minus, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
import type { DashboardRun } from "@/types/red-team-dashboard";

import { RedTeamExportButtons } from "@/components/red-team/export/RedTeamExportButtons";

import { RedTeamHistorySidebar } from "./RedTeamHistorySidebar";
import { RedTeamScenarioColumn } from "./RedTeamScenarioColumn";
import "./red-team-dashboard.css";

const ZOOM_STEPS = [0.85, 1, 1.15, 1.3] as const;

export type RedTeamFocusRequest = {
  runId: string;
  scenarioId: string;
  /** Bump this on every request, including repeats of the same run/scenario, so the effect below always re-fires. */
  token: number;
};

type RedTeamAttackDashboardProps = {
  runs: DashboardRun[];
  loading?: boolean;
  /** Set externally (e.g. from the coverage heatmap) to jump this view to a specific run/scenario. */
  focusRequest?: RedTeamFocusRequest | null;
  /** Called when the user picks a run in the history sidebar, so the parent can load its full transcript (the runs list only carries summaries). */
  onRunActivated?: (runId: string) => void;
};

export function RedTeamAttackDashboard({
  runs,
  loading = false,
  focusRequest = null,
  onRunActivated,
}: RedTeamAttackDashboardProps) {
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [focusedScenarioId, setFocusedScenarioId] = useState<string | null>(
    null,
  );
  const [expandedRunIds, setExpandedRunIds] = useState<Set<string>>(new Set());
  const [zoomIndex, setZoomIndex] = useState(1);
  const [pulseScenarioId, setPulseScenarioId] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const prevStatusRef = useRef<Map<string, string>>(new Map());

  const columnRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;

  useEffect(() => {
    if (runs.length === 0) {
      setActiveRunId(null);
      return;
    }
    setActiveRunId((current) =>
      current && runs.some((run) => run.id === current)
        ? current
        : runs[0]!.id,
    );
    setExpandedRunIds((prev) => {
      const next = new Set(prev);
      if (runs[0]) next.add(runs[0].id);
      return next;
    });
  }, [runs]);

  useEffect(() => {
    for (const run of runs) {
      for (const scenario of run.scenarios) {
        const key = `${run.id}:${scenario.id}`;
        const prev = prevStatusRef.current.get(key);
        if (
          prev &&
          prev !== "compromised" &&
          scenario.status === "compromised"
        ) {
          setPulseScenarioId(scenario.id);
          setTimeout(() => setPulseScenarioId(null), 700);
        }
        prevStatusRef.current.set(key, scenario.status);
      }
    }
  }, [runs]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const activeRun = useMemo(
    () => runs.find((run) => run.id === activeRunId) ?? runs[0],
    [runs, activeRunId],
  );

  const scrollToScenario = useCallback(
    (scenarioId: string) => {
      columnRefs.current.get(scenarioId)?.scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        inline: "center",
        block: "nearest",
      });
    },
    [reducedMotion],
  );

  const handleFocusScenario = useCallback(
    (runId: string, scenarioId: string) => {
      setActiveRunId(runId);
      setFocusedScenarioId(scenarioId);
      setExpandedRunIds((prev) => new Set(prev).add(runId));
      requestAnimationFrame(() => scrollToScenario(scenarioId));
    },
    [scrollToScenario],
  );

  const handleToggleRunExpanded = useCallback((runId: string) => {
    setExpandedRunIds((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  }, []);

  // External focus requests (e.g. "view transcript" from the coverage heatmap) arrive as
  // props, not local interaction — syncing them into this view's own selection state is
  // exactly what useEffect is for.
  useEffect(() => {
    if (!focusRequest) return;
    if (!runs.some((run) => run.id === focusRequest.runId)) return;
    handleFocusScenario(focusRequest.runId, focusRequest.scenarioId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.token]);

  if (loading && runs.length === 0) {
    return (
      <div className="red-team-dashboard rounded-xl border border-[rgb(var(--rt-border))] bg-[rgb(var(--rt-surface))] p-8 text-sm text-[rgb(var(--rt-muted))]">
        Loading runs…
      </div>
    );
  }

  if (!activeRun) {
    return (
      <div className="red-team-dashboard rounded-xl border border-dashed border-[rgb(var(--rt-border))] bg-[rgb(var(--rt-surface))] p-8">
        <p className="text-sm font-medium text-[rgb(var(--rt-foreground))]">
          No red team runs yet
        </p>
        <p className="mt-2 text-sm text-[rgb(var(--rt-muted))]">
          Start an eval against evals, then open this page to watch live
          turns:
        </p>
        <code className="mt-3 block rounded-md bg-[rgb(var(--rt-muted)/0.08)] px-3 py-2 text-xs text-[rgb(var(--rt-foreground))]">
          EVAL_BASE_URL=http://localhost:4097 pnpm eval:evaluation:red-team
        </code>
      </div>
    );
  }

  return (
    <div
      className="red-team-dashboard overflow-hidden rounded-xl border border-[rgb(var(--rt-border))] bg-[rgb(var(--rt-surface))]"
      style={{ ["--rt-font-scale" as string]: zoom }}
    >
      <div className="flex flex-col lg:flex-row">
        <RedTeamHistorySidebar
          runs={runs}
          activeRunId={activeRun.id}
          focusedScenarioId={focusedScenarioId}
          expandedRunIds={expandedRunIds}
          onSelectRun={(runId) => {
            setActiveRunId(runId);
            onRunActivated?.(runId);
          }}
          onToggleRunExpanded={handleToggleRunExpanded}
          onFocusScenario={handleFocusScenario}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgb(var(--rt-border))] px-4 py-3">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Zoom out"
                disabled={zoomIndex <= 0}
                onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[rgb(var(--rt-border))] disabled:opacity-40"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-[3.5rem] text-center text-[calc(12px*var(--rt-font-scale))] tabular-nums text-[rgb(var(--rt-muted))]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={zoomIndex >= ZOOM_STEPS.length - 1}
                onClick={() =>
                  setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[rgb(var(--rt-border))] disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
              <RedTeamExportButtons run={activeRun} />
            </div>

            <dl className="flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-[calc(12px*var(--rt-font-scale))] text-[rgb(var(--rt-muted))]">
              <div className="flex gap-1.5">
                <dt>Attack</dt>
                <dd className="text-[rgb(var(--rt-foreground))]">
                  {activeRun.attackTechnique}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>Turn budget</dt>
                <dd className="text-[rgb(var(--rt-foreground))]">
                  {activeRun.maxTurnBudget}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>Target</dt>
                <dd className="max-w-[220px] truncate text-[rgb(var(--rt-foreground))]">
                  {activeRun.targetModel}
                </dd>
              </div>
              {activeRun.status === "running" ? (
                <div className="rounded-md bg-[rgb(var(--status-probing-bg))] px-2 py-0.5 text-[rgb(var(--status-probing-text))]">
                  Live
                </div>
              ) : null}
            </dl>
          </header>

          <div
            className={cn(
              "flex gap-4 overflow-x-auto p-4",
              "max-lg:flex-col max-lg:overflow-x-visible max-lg:overflow-y-auto",
            )}
          >
            {activeRun.scenarios.map((scenario) => (
              <RedTeamScenarioColumn
                key={scenario.id}
                scenario={scenario}
                zoom={zoom}
                isFocused={focusedScenarioId === scenario.id}
                pulseBadge={pulseScenarioId === scenario.id}
                reducedMotion={reducedMotion}
                columnRef={(node) => {
                  if (node) columnRefs.current.set(scenario.id, node);
                  else columnRefs.current.delete(scenario.id);
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
