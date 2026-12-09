"use client";

import { useEffect, useState, useCallback, type ComponentType } from "react";
import Link from "next/link";
import {
  Activity,
  BarChart3,
  ChevronDown,
  Database,
  ExternalLink,
  FileText,
  FlaskConical,
  GitBranch,
  ListChecks,
  Loader2,
  Play,
  ShieldAlert,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import { formatCompactRelative } from "@/lib/project-activity";
import { formatTimelineTimestamp } from "@/lib/project-overview";
import { cn } from "@/lib/utils";
import type {
  ActivityTimelineGroup,
  DailyBriefingData,
  OverviewHealthStatus,
  OverviewMetricCard,
  OverviewSnapshotItem,
  OverviewSnapshotTone,
  ProjectActivityKind,
  TimelineBucketId,
} from "@/types/project-activity";

type DailyBriefingOverviewProps = {
  initialData: DailyBriefingData;
};

type UiState = {
  refreshing: boolean;
  expanded: string[];
};

const kindIcon: Record<
  ProjectActivityKind,
  ComponentType<{ className?: string }>
> = {
  eval_run: ListChecks,
  dataset_created: Database,
  dataset_updated: Database,
  prompt_created: FileText,
  prompt_updated: FileText,
  experiment_run: FlaskConical,
  prompt_optimization: Sparkles,
  red_team_run: ShieldAlert,
  pipeline_run: GitBranch,
  traces_logged: Activity,
};

const metricIcon: Record<string, ComponentType<{ className?: string }>> = {
  traces: Activity,
  experiments: FlaskConical,
  datasets: Database,
  prompts: FileText,
  benchmarks: BarChart3,
  "red-team": ShieldAlert,
};

const snapshotToneClass: Record<OverviewSnapshotTone, string> = {
  neutral: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success",
  warn: "bg-warn-soft text-warn",
  error: "bg-error-soft text-error",
};

const healthCopy: Record<
  OverviewHealthStatus,
  { label: string; className: string; dot: string }
> = {
  healthy: {
    label: "Healthy",
    className: "text-success",
    dot: "bg-success",
  },
  degraded: {
    label: "Needs attention",
    className: "text-warn",
    dot: "bg-warn",
  },
  idle: {
    label: "Idle",
    className: "text-text-secondary",
    dot: "bg-text-tertiary",
  },
};

function Sparkline({ values }: { values: number[] }) {
  const width = 72;
  const height = 28;
  const max = Math.max(...values, 1);
  const points = values
    .map((value, index) => {
      const x = values.length === 1 ? width : (index / (values.length - 1)) * width;
      const y = height - (value / max) * (height - 4) - 2;
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="text-accent/50"
      aria-hidden
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points}
      />
    </svg>
  );
}

function MetricCell({ metric }: { metric: OverviewMetricCard }) {
  const Icon = metricIcon[metric.id] ?? Activity;

  return (
    <Link
      href={metric.href}
      data-test={`metric-${metric.id}`}
      className="flex min-h-[108px] flex-col justify-between bg-surface px-4 py-4 transition-colors hover:bg-accent-soft/60"
    >
      <div className="flex items-center gap-2 text-text-secondary">
        <Icon className="h-3.5 w-3.5" />
        <span className="text-xs font-medium">{metric.label}</span>
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <p className="text-[22px] font-semibold leading-none tracking-tight text-text-primary">
          {metric.count.toLocaleString("en-US")}
        </p>
        <Sparkline values={metric.sparkline} />
      </div>
      <p className="mt-2 text-[11px] text-text-tertiary">{metric.deltaLabel}</p>
    </Link>
  );
}

function SnapshotCell({ item }: { item: OverviewSnapshotItem }) {
  const Icon =
    item.id === "traces"
      ? Activity
      : item.id === "prompts"
        ? FileText
        : item.id === "failed"
          ? FlaskConical
          : BarChart3;

  return (
    <div className="flex items-center gap-3">
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-control",
          snapshotToneClass[item.tone],
        )}
      >
        <Icon className="h-3.5 w-3.5" />
      </div>
      <div className="min-w-0">
        <p className="text-[15px] font-semibold tabular-nums text-text-primary">
          {item.value}
        </p>
        <p className="text-xs text-text-secondary">{item.label}</p>
      </div>
    </div>
  );
}

function groupHeadline(group: ActivityTimelineGroup) {
  if (group.items.length === 1) {
    const item = group.items[0]!;
    return (
      <>
        <span className="font-medium text-text-primary">{item.label}</span>
        {item.detail ? (
          <span className="text-text-secondary">: {item.detail}</span>
        ) : null}
      </>
    );
  }

  return <span className="font-medium text-text-primary">{group.title}</span>;
}

function TimelineGroup({
  group,
  bucketId,
  expanded,
  onToggle,
}: {
  group: ActivityTimelineGroup;
  bucketId: TimelineBucketId;
  expanded: boolean;
  onToggle: () => void;
}) {
  const Icon = kindIcon[group.kind];
  const nested = group.items.length > 1;

  return (
    <div>
      <div className="flex items-start gap-3 py-2">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent">
          <Icon className="h-3.5 w-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          {nested ? (
            <button
              type="button"
              onClick={onToggle}
              data-test={`activity-group-${group.id}`}
              className="flex w-full items-start justify-between gap-3 text-left"
            >
              <p className="text-sm leading-6">{groupHeadline(group)}</p>
              <span className="inline-flex shrink-0 items-center gap-2 pt-0.5 text-xs text-text-tertiary">
                <span className="inline-flex items-center gap-1 rounded-full border border-border px-1.5 py-0.5">
                  {group.items.length} items
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", expanded && "rotate-180")}
                  />
                </span>
                <time>{formatTimelineTimestamp(group.occurredAt, bucketId)}</time>
              </span>
            </button>
          ) : (
            <Link
              href={group.items[0]?.href ?? group.href}
              data-test={`activity-${group.kind}`}
              className="flex items-start justify-between gap-3 hover:text-text-primary"
            >
              <p className="text-sm leading-6">{groupHeadline(group)}</p>
              <time className="shrink-0 pt-0.5 text-xs text-text-tertiary">
                {formatTimelineTimestamp(group.occurredAt, bucketId)}
              </time>
            </Link>
          )}

          {nested && expanded ? (
            <ul className="mt-1 space-y-1 border-l border-border pl-3">
              {group.items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="flex items-baseline justify-between gap-3 py-1 text-sm text-text-secondary hover:text-text-primary"
                  >
                    <span className="truncate">{item.detail || item.label}</span>
                    <time className="shrink-0 text-xs text-text-tertiary">
                      {formatTimelineTimestamp(item.occurredAt, bucketId)}
                    </time>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function DailyBriefingOverview({ initialData }: DailyBriefingOverviewProps) {
  const [ui, setUi] = useState<UiState>({ refreshing: false, expanded: [] });
  const [data, setData] = useState(initialData);

  useEffect(() => {
    setData(initialData);
    setUi((current) => ({ ...current, refreshing: false }));
  }, [initialData]);

  const refreshBriefing = useCallback(async () => {
    setUi((current) => ({ ...current, refreshing: true }));
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(data.projectId)}/briefing`,
        { cache: "no-store", credentials: "include" },
      );
      if (!response.ok) {
        throw new Error(`Failed to refresh overview (${response.status})`);
      }
      const next = (await response.json()) as DailyBriefingData;
      setData(next);
    } catch {
      // Keep previous paint; user can click Run again.
    } finally {
      setUi((current) => ({ ...current, refreshing: false }));
    }
  }, [data.projectId]);

  useEffect(() => {
    const unsubscribe = subscribeDashboardStream({
      projectId: data.projectId,
      onEvent: (event) => {
        if (event.type !== "eval.run.completed" && event.type !== "trace.completed") {
          return;
        }
        void refreshBriefing();
      },
    });
    return unsubscribe;
  }, [data.projectId, refreshBriefing]);

  const logsHref = `/dashboard/projects/${encodeURIComponent(data.projectId)}/observability/all-traces`;
  const dashboardsHref = `/dashboard/projects/${encodeURIComponent(data.projectId)}/dashboard`;
  const health = healthCopy[data.healthStatus];
  const briefingIsEmpty =
    data.briefingBullets.length === 1 &&
    data.briefingBullets[0]?.startsWith("No project activity");

  function toggleGroup(id: string) {
    setUi((current) => ({
      ...current,
      expanded: current.expanded.includes(id)
        ? current.expanded.filter((value) => value !== id)
        : [...current.expanded, id],
    }));
  }

  function runAgain() {
    void refreshBriefing();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="font-heading text-[28px] font-semibold leading-8 tracking-tight text-text-primary">
            Workspace overview
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            Good {data.timeOfDay}, {data.greetingName}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={logsHref}>
              View logs
              <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href={dashboardsHref}>
              View dashboards
              <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </header>

      {data.loadError ? (
        <p className="text-sm text-warn">
          Some activity sources failed to load: {data.loadError}
        </p>
      ) : null}

      <section data-test="daily-briefing">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-text-primary">Daily briefing</h2>
            {data.lastActivityAt ? (
              <span className="text-xs text-text-tertiary">
                {formatCompactRelative(data.lastActivityAt)}
              </span>
            ) : null}
            <span
              className={cn(
                "inline-flex items-center gap-1.5 text-xs font-medium",
                health.className,
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", health.dot)} />
              {health.label}
            </span>
          </div>
          <Button
            size="sm"
            onClick={runAgain}
            disabled={ui.refreshing}
            data-test="run-briefing-again"
          >
            {ui.refreshing ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="mr-1.5 h-3.5 w-3.5" />
            )}
            Run again
          </Button>
        </div>

        {!briefingIsEmpty ? (
          <ul className="mt-4 space-y-1.5 text-sm text-text-secondary">
            {data.briefingBullets.map((bullet) => (
              <li key={bullet} className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-text-tertiary" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-text-tertiary">
            No project activity in the last 24 hours.
          </p>
        )}

        <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
          {data.snapshot.map((item) => (
            <SnapshotCell key={item.id} item={item} />
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-text-primary">Key metrics</h2>
        <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3 xl:grid-cols-6">
          {data.metrics.map((metric) => (
            <MetricCell key={metric.id} metric={metric} />
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-text-primary">Recent activity</h2>
        {data.timeline.length === 0 ? (
          <p className="mt-3 text-sm text-text-tertiary">
            No recent activity. Run an eval, create a dataset, or push a prompt.
          </p>
        ) : (
          <div className="mt-2 divide-y divide-border">
            {data.timeline.map((bucket) => (
              <div
                key={bucket.id}
                className="grid gap-2 py-4 md:grid-cols-[140px_minmax(0,1fr)] md:gap-8"
              >
                <div className="pt-2">
                  <p className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
                    {bucket.label}
                  </p>
                  {bucket.rangeLabel ? (
                    <p className="mt-1 text-[11px] text-text-tertiary">
                      {bucket.rangeLabel}
                    </p>
                  ) : null}
                </div>
                <div>
                  {bucket.groups.map((group) => (
                    <TimelineGroup
                      key={group.id}
                      group={group}
                      bucketId={bucket.id}
                      expanded={ui.expanded.includes(group.id)}
                      onToggle={() => toggleGroup(group.id)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
