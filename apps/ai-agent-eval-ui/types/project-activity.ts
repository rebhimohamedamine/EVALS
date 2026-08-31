export type ProjectActivityKind =
  | "eval_run"
  | "dataset_created"
  | "dataset_updated"
  | "prompt_created"
  | "prompt_updated"
  | "experiment_run"
  | "prompt_optimization"
  | "red_team_run"
  | "pipeline_run"
  | "traces_logged";

export type ProjectActivityItem = {
  id: string;
  kind: ProjectActivityKind;
  label: string;
  detail: string;
  occurredAt: string;
  href: string;
};

export type OverviewHealthStatus = "healthy" | "degraded" | "idle";

export type OverviewTimeOfDay = "morning" | "afternoon" | "evening";

export type OverviewSnapshotTone = "neutral" | "success" | "warn" | "error";

export type OverviewSnapshotItem = {
  id: string;
  label: string;
  value: string;
  tone: OverviewSnapshotTone;
};

export type OverviewMetricCard = {
  id: string;
  label: string;
  href: string;
  count: number;
  deltaLabel: string;
  sparkline: number[];
};

export type TimelineBucketId = "today" | "yesterday" | "last_7_days" | "earlier";

export type ActivityTimelineGroup = {
  id: string;
  kind: ProjectActivityKind;
  title: string;
  href: string;
  occurredAt: string;
  items: ProjectActivityItem[];
};

export type ActivityTimelineBucket = {
  id: TimelineBucketId;
  label: string;
  rangeLabel: string | null;
  groups: ActivityTimelineGroup[];
};

export type DailyBriefingData = {
  projectId: string;
  greetingName: string;
  timeOfDay: OverviewTimeOfDay;
  lastActivityAt: string | null;
  healthStatus: OverviewHealthStatus;
  snapshot: OverviewSnapshotItem[];
  metrics: OverviewMetricCard[];
  briefingBullets: string[];
  timeline: ActivityTimelineBucket[];
  loadError: string | null;
};

export type PromptStudioPromptSummary = {
  id: string;
  alias: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  latestVersion?: {
    version: number;
    label?: string;
    committedAt: string;
  };
};
