import type { ConversationDataset, EvalDataset } from "@/types/evaluation";
import type { EvalPipeline, EvalPipelineRunRecord } from "@/types/nocode-pipeline";
import type { PromptOptimizationReportSummary } from "@/types/prompt-optimizations";
import type {
  ProjectActivityItem,
  ProjectActivityKind,
  PromptStudioPromptSummary,
} from "@/types/project-activity";
import type { RepositoryExperimentRun } from "@/types/repository-experiments";
import type { DashboardRun } from "@/types/red-team-dashboard";
import type { TestRunSeries } from "@/types/evaluation-run-series";

export const DAY_MS = 86_400_000;
const BRIEFING_WINDOW_MS = DAY_MS;
const ACTIVITY_LOOKBACK_MS = 30 * DAY_MS;

type TraceDayBucket = {
  dayKey: string;
  count: number;
  latestAt: string;
};

export type BuildProjectActivityInput = {
  projectId: string;
  testRunSeries: TestRunSeries[];
  singleTurnDatasets: EvalDataset[];
  multiTurnDatasets: ConversationDataset[];
  prompts: PromptStudioPromptSummary[];
  promptOptimizations: PromptOptimizationReportSummary[];
  experimentRuns: RepositoryExperimentRun[];
  redTeamRuns: DashboardRun[];
  pipelineRuns: Array<EvalPipelineRunRecord & { pipelineName: string }>;
  traceDayBuckets: TraceDayBucket[];
  now?: number;
};

function projectPath(projectId: string, suffix: string) {
  return `/dashboard/projects/${encodeURIComponent(projectId)}${suffix}`;
}

export function parseTimestamp(value: string) {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function isWithinWindow(timestamp: string, windowMs: number, now: number) {
  const parsed = parseTimestamp(timestamp);
  if (parsed === null) return false;
  return now - parsed <= windowMs;
}

function formatActivityTimestamp(value: string, now: number) {
  const parsed = parseTimestamp(value);
  if (parsed === null) return "Unknown time";

  const diffMs = now - parsed;
  const date = new Date(parsed);
  const timeLabel = date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });

  if (diffMs < DAY_MS) {
    return `Today, ${timeLabel}`;
  }

  const diffDays = Math.floor(diffMs / DAY_MS);
  if (diffDays === 1) {
    return `1 day ago, ${timeLabel}`;
  }

  if (diffDays < 7) {
    return `${diffDays} days ago, ${timeLabel}`;
  }

  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: date.getFullYear() !== new Date(now).getFullYear() ? "numeric" : undefined,
  });
}

function datasetKindForEvalDataset(dataset: EvalDataset) {
  return dataset.sourceType === "benchmark" ? "benchmark" : "single-turn";
}

function pushActivity(
  items: ProjectActivityItem[],
  item: Omit<ProjectActivityItem, "id"> & { id?: string },
) {
  items.push({
    ...item,
    id: item.id ?? `${item.kind}:${item.occurredAt}:${item.label}`,
  });
}

function runTypeLabel(series: TestRunSeries) {
  if (series.sourceType === "benchmark") return "Benchmark eval";
  if (series.turnType === "multi-turn") return "Multi-turn eval";
  return "Single-turn eval";
}

export function buildTraceDayBuckets(
  traceTimestamps: string[],
  now = Date.now(),
): TraceDayBucket[] {
  const cutoff = now - ACTIVITY_LOOKBACK_MS;
  const buckets = new Map<string, TraceDayBucket>();

  for (const timestamp of traceTimestamps) {
    const parsed = parseTimestamp(timestamp);
    if (parsed === null || parsed < cutoff) continue;

    const dayKey = new Date(parsed).toISOString().slice(0, 10);
    const existing = buckets.get(dayKey);
    if (!existing) {
      buckets.set(dayKey, { dayKey, count: 1, latestAt: timestamp });
      continue;
    }

    existing.count += 1;
    if (parsed > parseTimestamp(existing.latestAt)!) {
      existing.latestAt = timestamp;
    }
  }

  return Array.from(buckets.values()).sort(
    (left, right) =>
      parseTimestamp(right.latestAt)! - parseTimestamp(left.latestAt)!,
  );
}

export function buildProjectActivity(input: BuildProjectActivityInput) {
  const now = input.now ?? Date.now();
  const items: ProjectActivityItem[] = [];

  for (const series of input.testRunSeries) {
    for (const version of series.versions) {
      if (!isWithinWindow(version.createdAt, ACTIVITY_LOOKBACK_MS, now)) {
        continue;
      }

      pushActivity(items, {
        id: `eval_run:${version.runId}`,
        kind: "eval_run",
        label: `${runTypeLabel(series)} completed`,
        detail: series.identifier,
        occurredAt: version.createdAt,
        href: projectPath(input.projectId, "/test-runs"),
      });
    }
  }

  for (const dataset of input.singleTurnDatasets) {
    const kind = datasetKindForEvalDataset(dataset);
    const href = projectPath(
      input.projectId,
      `/datasets/${kind}/${encodeURIComponent(dataset.id)}`,
    );

    if (isWithinWindow(dataset.createdAt, ACTIVITY_LOOKBACK_MS, now)) {
      pushActivity(items, {
        id: `dataset_created:${dataset.id}`,
        kind: "dataset_created",
        label: "Dataset created",
        detail: dataset.name,
        occurredAt: dataset.createdAt,
        href,
      });
    }

    const createdMs = parseTimestamp(dataset.createdAt);
    const updatedMs = parseTimestamp(dataset.updatedAt);
    if (
      updatedMs !== null &&
      createdMs !== null &&
      updatedMs - createdMs > 60_000 &&
      isWithinWindow(dataset.updatedAt, ACTIVITY_LOOKBACK_MS, now)
    ) {
      pushActivity(items, {
        id: `dataset_updated:${dataset.id}:${dataset.updatedAt}`,
        kind: "dataset_updated",
        label: "Dataset updated",
        detail: dataset.name,
        occurredAt: dataset.updatedAt,
        href,
      });
    }
  }

  for (const dataset of input.multiTurnDatasets) {
    const href = projectPath(
      input.projectId,
      `/datasets/multi-turn/${encodeURIComponent(dataset.id)}`,
    );

    if (isWithinWindow(dataset.createdAt, ACTIVITY_LOOKBACK_MS, now)) {
      pushActivity(items, {
        id: `dataset_created:${dataset.id}`,
        kind: "dataset_created",
        label: "Dataset created",
        detail: dataset.name,
        occurredAt: dataset.createdAt,
        href,
      });
    }

    const createdMs = parseTimestamp(dataset.createdAt);
    const updatedMs = parseTimestamp(dataset.updatedAt);
    if (
      updatedMs !== null &&
      createdMs !== null &&
      updatedMs - createdMs > 60_000 &&
      isWithinWindow(dataset.updatedAt, ACTIVITY_LOOKBACK_MS, now)
    ) {
      pushActivity(items, {
        id: `dataset_updated:${dataset.id}:${dataset.updatedAt}`,
        kind: "dataset_updated",
        label: "Dataset updated",
        detail: dataset.name,
        occurredAt: dataset.updatedAt,
        href,
      });
    }
  }

  for (const prompt of input.prompts) {
    const version = prompt.latestVersion?.version ?? 1;
    const versionLabel = prompt.latestVersion?.label
      ? `${prompt.alias} ${prompt.latestVersion.label}`
      : `${prompt.alias} v${version}`;
    const href = projectPath(input.projectId, "/prompts");
    const committedAt = prompt.latestVersion?.committedAt ?? prompt.updatedAt;

    if (isWithinWindow(prompt.createdAt, ACTIVITY_LOOKBACK_MS, now)) {
      pushActivity(items, {
        id: `prompt_created:${prompt.id}`,
        kind: "prompt_created",
        label: "Prompt created",
        detail: versionLabel,
        occurredAt: prompt.createdAt,
        href,
      });
    } else if (isWithinWindow(committedAt, ACTIVITY_LOOKBACK_MS, now)) {
      pushActivity(items, {
        id: `prompt_updated:${prompt.id}:${committedAt}`,
        kind: "prompt_updated",
        label: "Prompt updated",
        detail: versionLabel,
        occurredAt: committedAt,
        href,
      });
    }
  }

  for (const report of input.promptOptimizations) {
    if (!isWithinWindow(report.createdAt, ACTIVITY_LOOKBACK_MS, now)) continue;

    pushActivity(items, {
      id: `prompt_optimization:${report.id}`,
      kind: "prompt_optimization",
      label: "Prompt optimization completed",
      detail: report.label,
      occurredAt: report.createdAt,
      href: projectPath(input.projectId, "/prompts"),
    });
  }

  for (const run of input.experimentRuns) {
    if (!isWithinWindow(run.createdAt, ACTIVITY_LOOKBACK_MS, now)) continue;

    pushActivity(items, {
      id: `experiment_run:${run.id}`,
      kind: "experiment_run",
      label: "Experiment run completed",
      detail: run.datasetName,
      occurredAt: run.createdAt,
      href: projectPath(input.projectId, "/experiments"),
    });
  }

  for (const run of input.redTeamRuns) {
    if (!isWithinWindow(run.startedAt, ACTIVITY_LOOKBACK_MS, now)) continue;

    pushActivity(items, {
      id: `red_team_run:${run.id}`,
      kind: "red_team_run",
      label: "Red team run",
      detail: run.label,
      occurredAt: run.startedAt,
      href: projectPath(input.projectId, "/red-team"),
    });
  }

  for (const run of input.pipelineRuns) {
    if (!isWithinWindow(run.createdAt, ACTIVITY_LOOKBACK_MS, now)) continue;

    pushActivity(items, {
      id: `pipeline_run:${run.runId}`,
      kind: "pipeline_run",
      label: "Pipeline run",
      detail: run.pipelineName,
      occurredAt: run.createdAt,
      href: projectPath(input.projectId, "/pipelines"),
    });
  }

  for (const bucket of input.traceDayBuckets) {
    const parsed = parseTimestamp(bucket.latestAt);
    if (parsed === null || parsed < now - ACTIVITY_LOOKBACK_MS) continue;

    pushActivity(items, {
      id: `traces_logged:${bucket.dayKey}`,
      kind: "traces_logged",
      label: "Traces logged",
      detail: String(bucket.count),
      occurredAt: bucket.latestAt,
      href: projectPath(input.projectId, "/observability/all-traces"),
    });
  }

  const recentActivity = items.sort(
    (left, right) =>
      parseTimestamp(right.occurredAt)! - parseTimestamp(left.occurredAt)!,
  );

  return {
    recentActivity,
    activityTimestamps: recentActivity.map((item) => ({
      ...item,
      displayTime: formatActivityTimestamp(item.occurredAt, now),
    })),
  };
}

type BriefingCounts = Record<ProjectActivityKind, number>;

function initBriefingCounts(): BriefingCounts {
  return {
    eval_run: 0,
    dataset_created: 0,
    dataset_updated: 0,
    prompt_created: 0,
    prompt_updated: 0,
    experiment_run: 0,
    prompt_optimization: 0,
    red_team_run: 0,
    pipeline_run: 0,
    traces_logged: 0,
  };
}

export function buildBriefingBullets(
  input: BuildProjectActivityInput,
  recentActivity: ProjectActivityItem[],
) {
  const now = input.now ?? Date.now();
  const counts = initBriefingCounts();
  let traceCount24h = 0;

  for (const item of recentActivity) {
    if (!isWithinWindow(item.occurredAt, BRIEFING_WINDOW_MS, now)) continue;
    if (item.kind === "traces_logged") continue;
    counts[item.kind] += 1;
  }

  for (const bucket of input.traceDayBuckets) {
    if (!isWithinWindow(bucket.latestAt, BRIEFING_WINDOW_MS, now)) continue;
    traceCount24h += bucket.count;
  }

  const bullets: string[] = [];

  if (counts.eval_run > 0) {
    bullets.push(
      `${counts.eval_run} eval run${counts.eval_run === 1 ? "" : "s"} completed in the last 24 hours`,
    );
  }

  if (counts.dataset_created > 0) {
    bullets.push(
      `${counts.dataset_created} dataset${counts.dataset_created === 1 ? "" : "s"} created`,
    );
  }

  if (counts.dataset_updated > 0) {
    bullets.push(
      `${counts.dataset_updated} dataset${counts.dataset_updated === 1 ? "" : "s"} updated`,
    );
  }

  if (counts.prompt_created > 0) {
    bullets.push(
      `${counts.prompt_created} prompt${counts.prompt_created === 1 ? "" : "s"} created`,
    );
  }

  if (counts.prompt_updated > 0) {
    bullets.push(
      `${counts.prompt_updated} prompt version${counts.prompt_updated === 1 ? "" : "s"} pushed`,
    );
  }

  if (counts.prompt_optimization > 0) {
    bullets.push(
      `${counts.prompt_optimization} prompt optimization${counts.prompt_optimization === 1 ? "" : "s"} finished`,
    );
  }

  if (counts.experiment_run > 0) {
    bullets.push(
      `${counts.experiment_run} experiment run${counts.experiment_run === 1 ? "" : "s"} completed`,
    );
  }

  if (counts.red_team_run > 0) {
    bullets.push(
      `${counts.red_team_run} red team run${counts.red_team_run === 1 ? "" : "s"} started`,
    );
  }

  if (counts.pipeline_run > 0) {
    bullets.push(
      `${counts.pipeline_run} pipeline run${counts.pipeline_run === 1 ? "" : "s"} executed`,
    );
  }

  if (traceCount24h > 0) {
    bullets.push(
      `${traceCount24h} trace${traceCount24h === 1 ? "" : "s"} logged`,
    );
  }

  if (bullets.length === 0) {
    bullets.push("No project activity recorded in the last 24 hours.");
  }

  return bullets;
}

export function greetingFromEmail(email: string | null | undefined) {
  if (!email) return "there";
  const local = email.split("@")[0]?.trim() ?? "";
  const token =
    local.split(/[._+-]/).find((part) => /[a-zA-Z]/.test(part)) ?? local;
  const letters = token.replace(/\d+/g, "");
  if (!letters) return "there";
  return letters.charAt(0).toUpperCase() + letters.slice(1).toLowerCase();
}

export function timeOfDayFromNow(now = Date.now()): "morning" | "afternoon" | "evening" {
  const hour = new Date(now).getHours();
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

export function formatCompactRelative(occurredAt: string, now = Date.now()) {
  const parsed = parseTimestamp(occurredAt);
  if (parsed === null) return "Unknown";

  const diffMs = Math.max(0, now - parsed);
  if (diffMs < 60_000) return "Just now";
  if (diffMs < 3_600_000) {
    const minutes = Math.round(diffMs / 60_000);
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  }
  if (diffMs < DAY_MS) {
    const hours = Math.round(diffMs / 3_600_000);
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }

  const days = Math.floor(diffMs / DAY_MS);
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

export function formatClockTime(occurredAt: string) {
  const parsed = parseTimestamp(occurredAt);
  if (parsed === null) return "";
  return new Date(parsed).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function startOfLocalDay(ms: number) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function formatActivityDisplayTime(occurredAt: string, now = Date.now()) {
  return formatActivityTimestamp(occurredAt, now);
}

export type EvalPipelineWithRuns = {
  pipeline: EvalPipeline;
  runs: EvalPipelineRunRecord[];
};

export function flattenPipelineRuns(
  pipelines: EvalPipelineWithRuns[],
): Array<EvalPipelineRunRecord & { pipelineName: string }> {
  return pipelines.flatMap(({ pipeline, runs }) =>
    runs.map((run) => ({
      ...run,
      pipelineName: pipeline.name,
    })),
  );
}
