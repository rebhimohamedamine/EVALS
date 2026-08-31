import {
  DAY_MS,
  buildBriefingBullets,
  buildProjectActivity,
  formatClockTime,
  formatCompactRelative,
  greetingFromEmail,
  isWithinWindow,
  parseTimestamp,
  startOfLocalDay,
  timeOfDayFromNow,
  type BuildProjectActivityInput,
} from "@/lib/project-activity";
import type {
  ActivityTimelineBucket,
  ActivityTimelineGroup,
  DailyBriefingData,
  OverviewHealthStatus,
  OverviewMetricCard,
  OverviewSnapshotItem,
  ProjectActivityItem,
  ProjectActivityKind,
  TimelineBucketId,
} from "@/types/project-activity";

const PREV_WINDOW_MS = 7 * DAY_MS;
const WEEK_MS = 7 * DAY_MS;

type ActivityFamily =
  | "eval"
  | "dataset"
  | "prompt"
  | "prompt_optimization"
  | "experiment"
  | "red_team"
  | "pipeline"
  | "traces";

const KIND_FAMILY: Record<ProjectActivityKind, ActivityFamily> = {
  eval_run: "eval",
  dataset_created: "dataset",
  dataset_updated: "dataset",
  prompt_created: "prompt",
  prompt_updated: "prompt",
  prompt_optimization: "prompt_optimization",
  experiment_run: "experiment",
  red_team_run: "red_team",
  pipeline_run: "pipeline",
  traces_logged: "traces",
};

const FAMILY_INDEX_HREF: Record<ActivityFamily, string> = {
  eval: "/test-runs",
  dataset: "/datasets",
  prompt: "/prompts",
  prompt_optimization: "/prompts",
  experiment: "/experiments",
  red_team: "/red-team",
  pipeline: "/pipelines",
  traces: "/observability/all-traces",
};

const FAMILY_FALLBACK_TITLE: Record<ActivityFamily, string> = {
  eval: "Evaluations",
  dataset: "Datasets",
  prompt: "Prompts",
  prompt_optimization: "Prompt optimization completed",
  experiment: "Experiments",
  red_team: "Red team runs",
  pipeline: "Pipeline runs",
  traces: "Traces logged",
};

function projectPath(projectId: string, suffix: string) {
  return `/dashboard/projects/${encodeURIComponent(projectId)}${suffix}`;
}

function bucketForTimestamp(
  occurredAt: string,
  now: number,
): TimelineBucketId {
  const parsed = parseTimestamp(occurredAt);
  if (parsed === null) return "earlier";

  const today = startOfLocalDay(now);
  const yesterday = today - DAY_MS;
  const weekAgo = today - WEEK_MS;

  if (parsed >= today) return "today";
  if (parsed >= yesterday) return "yesterday";
  if (parsed >= weekAgo) return "last_7_days";
  return "earlier";
}

function lastSevenRangeLabel(now: number) {
  const today = startOfLocalDay(now);
  const end = today - DAY_MS;
  const start = today - WEEK_MS;
  const format = (ms: number) =>
    new Date(ms).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  return `${format(start)} – ${format(end)}`;
}

function groupTitle(items: ProjectActivityItem[], family: ActivityFamily) {
  const labels = new Set(items.map((item) => item.label));
  if (labels.size === 1) return items[0]!.label;
  return FAMILY_FALLBACK_TITLE[family];
}

function sortByOccurredAt(items: ProjectActivityItem[]) {
  return [...items].sort(
    (left, right) =>
      (parseTimestamp(right.occurredAt) ?? 0) -
      (parseTimestamp(left.occurredAt) ?? 0),
  );
}

export function buildActivityTimeline(
  items: ProjectActivityItem[],
  projectId: string,
  now = Date.now(),
): ActivityTimelineBucket[] {
  const grouped = new Map<TimelineBucketId, ProjectActivityItem[]>();
  for (const item of items) {
    const bucket = bucketForTimestamp(item.occurredAt, now);
    const current = grouped.get(bucket) ?? [];
    current.push(item);
    grouped.set(bucket, current);
  }

  const specs: Array<{
    id: TimelineBucketId;
    label: string;
    rangeLabel: string | null;
  }> = [
    { id: "today", label: "Today", rangeLabel: null },
    { id: "yesterday", label: "Yesterday", rangeLabel: null },
    {
      id: "last_7_days",
      label: "Last 7 days",
      rangeLabel: lastSevenRangeLabel(now),
    },
    { id: "earlier", label: "Earlier", rangeLabel: null },
  ];

  return specs
    .map((spec) => {
      const bucketItems = sortByOccurredAt(grouped.get(spec.id) ?? []);
      const families = new Map<ActivityFamily, ProjectActivityItem[]>();
      for (const item of bucketItems) {
        const family = KIND_FAMILY[item.kind];
        const current = families.get(family) ?? [];
        current.push(item);
        families.set(family, current);
      }

      const groups: ActivityTimelineGroup[] = Array.from(families.entries())
        .map(([family, familyItems]) => {
          const sorted = sortByOccurredAt(familyItems);
          const latest = sorted[0]!;
          return {
            id: `${spec.id}:${family}`,
            kind: latest.kind,
            title: groupTitle(sorted, family),
            href: projectPath(projectId, FAMILY_INDEX_HREF[family]),
            occurredAt: latest.occurredAt,
            items: sorted,
          };
        })
        .sort(
          (left, right) =>
            (parseTimestamp(right.occurredAt) ?? 0) -
            (parseTimestamp(left.occurredAt) ?? 0),
        );

      return { ...spec, groups };
    })
    .filter((bucket) => bucket.groups.length > 0);
}

export function formatTimelineTimestamp(
  occurredAt: string,
  bucketId: TimelineBucketId,
  now = Date.now(),
) {
  if (bucketId === "today" || bucketId === "yesterday") {
    return formatClockTime(occurredAt);
  }
  return formatCompactRelative(occurredAt, now);
}

function lastNDayStarts(now: number, days: number) {
  const today = startOfLocalDay(now);
  return Array.from({ length: days }, (_, index) => today - (days - 1 - index) * DAY_MS);
}

function sparklineFromTimestamps(timestamps: number[], now: number) {
  const starts = lastNDayStarts(now, 7);
  return starts.map(
    (start) =>
      timestamps.filter((value) => value >= start && value < start + DAY_MS).length,
  );
}

function deltaLabel(current: number, previous: number) {
  if (current === previous) return "0% vs last 7 days";
  if (previous === 0) return `+${current} vs last 7 days`;
  const pct = Math.round(((current - previous) / previous) * 100);
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct}% vs last 7 days`;
}

function windowCount(timestamps: number[], from: number, to: number) {
  return timestamps.filter((value) => value >= from && value < to).length;
}

function metricCard(input: {
  id: string;
  label: string;
  href: string;
  total: number;
  timestamps: number[];
  now: number;
}): OverviewMetricCard {
  const last7 = windowCount(input.timestamps, input.now - WEEK_MS, input.now);
  const prev7 = windowCount(
    input.timestamps,
    input.now - WEEK_MS - PREV_WINDOW_MS,
    input.now - WEEK_MS,
  );

  return {
    id: input.id,
    label: input.label,
    href: input.href,
    count: input.total,
    deltaLabel: deltaLabel(last7, prev7),
    sparkline: sparklineFromTimestamps(input.timestamps, input.now),
  };
}

function timestampsFromIso(values: Array<string | null | undefined>) {
  return values
    .map((value) => (value ? parseTimestamp(value) : null))
    .filter((value): value is number => value !== null);
}

export function buildOverviewMetrics(
  input: BuildProjectActivityInput,
): OverviewMetricCard[] {
  const now = input.now ?? Date.now();
  const base = `/dashboard/projects/${encodeURIComponent(input.projectId)}`;

  const traceTimes = timestampsFromIso(
    input.traceDayBuckets.flatMap((bucket) =>
      Array.from({ length: bucket.count }, () => bucket.latestAt),
    ),
  );
  const experimentTimes = timestampsFromIso(
    input.experimentRuns.map((run) => run.createdAt),
  );
  const datasetTimes = timestampsFromIso([
    ...input.singleTurnDatasets.map((dataset) => dataset.createdAt),
    ...input.multiTurnDatasets.map((dataset) => dataset.createdAt),
  ]);
  const promptTimes = timestampsFromIso(input.prompts.map((prompt) => prompt.createdAt));
  const benchmarkTimes = timestampsFromIso(
    input.testRunSeries
      .filter((series) => series.sourceType === "benchmark")
      .flatMap((series) => series.versions.map((version) => version.createdAt)),
  );
  const redTeamTimes = timestampsFromIso(
    input.redTeamRuns.map((run) => run.startedAt),
  );

  const datasetTotal =
    input.singleTurnDatasets.length + input.multiTurnDatasets.length;
  const benchmarkTotal = input.testRunSeries.filter(
    (series) => series.sourceType === "benchmark",
  ).length;
  const traceTotal = input.traceDayBuckets.reduce(
    (sum, bucket) => sum + bucket.count,
    0,
  );

  return [
    metricCard({
      id: "traces",
      label: "Traces",
      href: `${base}/observability/all-traces`,
      total: traceTotal,
      timestamps: traceTimes,
      now,
    }),
    metricCard({
      id: "experiments",
      label: "Experiments",
      href: `${base}/experiments`,
      total: input.experimentRuns.length,
      timestamps: experimentTimes,
      now,
    }),
    metricCard({
      id: "datasets",
      label: "Datasets",
      href: `${base}/datasets`,
      total: datasetTotal,
      timestamps: datasetTimes,
      now,
    }),
    metricCard({
      id: "prompts",
      label: "Prompts",
      href: `${base}/prompts`,
      total: input.prompts.length,
      timestamps: promptTimes,
      now,
    }),
    metricCard({
      id: "benchmarks",
      label: "Benchmarks",
      href: `${base}/test-runs`,
      total: benchmarkTotal,
      timestamps: benchmarkTimes,
      now,
    }),
    metricCard({
      id: "red-team",
      label: "Red team",
      href: `${base}/red-team`,
      total: input.redTeamRuns.length,
      timestamps: redTeamTimes,
      now,
    }),
  ];
}

export function buildHealthSnapshot(
  input: BuildProjectActivityInput,
  recentActivity: ProjectActivityItem[],
): {
  status: OverviewHealthStatus;
  snapshot: OverviewSnapshotItem[];
} {
  const now = input.now ?? Date.now();
  const day = DAY_MS;

  const traces24h = input.traceDayBuckets
    .filter((bucket) => isWithinWindow(bucket.latestAt, day, now))
    .reduce((sum, bucket) => sum + bucket.count, 0);

  const evalRuns24h = recentActivity.filter(
    (item) => item.kind === "eval_run" && isWithinWindow(item.occurredAt, day, now),
  ).length;

  const scores = input.testRunSeries.flatMap((series) =>
    series.versions
      .filter((version) => isWithinWindow(version.createdAt, day, now))
      .map((version) => version.avgScore),
  );
  const avgScore =
    scores.length > 0
      ? scores.reduce((sum, score) => sum + score, 0) / scores.length
      : null;

  const failedExperiments = input.experimentRuns.filter(
    (run) => run.status === "failed" && isWithinWindow(run.createdAt, day, now),
  ).length;

  const hasActivity = recentActivity.some((item) =>
    isWithinWindow(item.occurredAt, day, now),
  );

  let status: OverviewHealthStatus = "healthy";
  if (!hasActivity) status = "idle";
  else if (failedExperiments > 0 || (avgScore !== null && avgScore < 0.6)) {
    status = "degraded";
  }

  const snapshot: OverviewSnapshotItem[] = [
    {
      id: "traces",
      label: "Traces analyzed",
      value: traces24h.toLocaleString("en-US"),
      tone: "neutral",
    },
    {
      id: "prompts",
      label: "Prompts evaluated",
      value: evalRuns24h.toLocaleString("en-US"),
      tone: "success",
    },
    {
      id: "score",
      label: "Evaluation score",
      value: avgScore === null ? "—" : `${Math.round(avgScore * 100)} / 100`,
      tone: avgScore !== null && avgScore < 0.6 ? "warn" : "neutral",
    },
    {
      id: "failed",
      label: failedExperiments === 1 ? "Failed experiment" : "Failed experiments",
      value: String(failedExperiments),
      tone: failedExperiments > 0 ? "error" : "neutral",
    },
  ];

  return { status, snapshot };
}

export function buildWorkspaceOverview(
  input: BuildProjectActivityInput,
  email: string | null | undefined,
): Omit<DailyBriefingData, "projectId" | "loadError"> {
  const now = input.now ?? Date.now();
  const { recentActivity } = buildProjectActivity(input);
  const { status, snapshot } = buildHealthSnapshot(input, recentActivity);

  return {
    greetingName: greetingFromEmail(email),
    timeOfDay: timeOfDayFromNow(now),
    lastActivityAt: recentActivity[0]?.occurredAt ?? null,
    healthStatus: status,
    snapshot,
    metrics: buildOverviewMetrics(input),
    briefingBullets: buildBriefingBullets(input, recentActivity),
    timeline: buildActivityTimeline(recentActivity, input.projectId, now),
  };
}
