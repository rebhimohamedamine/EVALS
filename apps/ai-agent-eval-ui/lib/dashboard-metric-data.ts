import { fetchDashboardTraces } from "@/lib/api/dashboard";
import {
  fetchObservabilityMetricResults,
  type ObservabilityMetricResult,
} from "@/lib/api/evaluation";
import type { DashboardTraceListItem } from "@/types/observability";
import type {
  DashboardAggregation,
  DashboardAnalysisMode,
} from "@/types/dashboard-record";

export type MetricSeriesPoint = {
  label: string;
  [seriesKey: string]: string | number;
};

export type ProjectMetricStatus = {
  projectId: string;
  name: string;
  status: "ok" | "no-data" | "error";
  detail?: string;
};

export type MetricSeriesResult = {
  points: MetricSeriesPoint[];
  summary: number | null;
  seriesKeys: string[];
  seriesLabels: Record<string, string>;
  seriesSummaries: Record<string, number>;
  projectStatuses: ProjectMetricStatus[];
  source: "live" | "empty";
  detail?: string;
};

type ProjectSeriesInput = {
  projectId: string;
  name: string;
};

type MetricLookup = {
  metricKey: string;
  level?: "span" | "trace" | "session";
};

type EntityMetricRow = {
  updatedAt: string;
  score: number;
};

const LEVELS = ["span", "trace", "session"] as const;

const TRACE_LIMIT = 10_000;

// Telemetry metrics are derived from trace data rather than scored results.
// Error/success rates are 0/1 per trace, so averaging them yields the ratio.
const TELEMETRY_METRICS: Record<
  string,
  (trace: DashboardTraceListItem) => number
> = {
  latencyms: (trace) => trace.durationMs,
  latency: (trace) => trace.durationMs,
  totaltokens: (trace) => trace.tokens?.total ?? 0,
  errorrate: (trace) => (trace.status === "error" ? 1 : 0),
  successrate: (trace) => (trace.status === "error" ? 0 : 1),
};

function telemetryExtractor(lookup: MetricLookup, metricName: string) {
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    TELEMETRY_METRICS[normalize(lookup.metricKey)] ??
    TELEMETRY_METRICS[normalize(metricName)]
  );
}

async function loadTelemetryRows(
  projectId: string,
  extract: (trace: DashboardTraceListItem) => number,
): Promise<ProjectMetricRows> {
  try {
    const traces = await fetchDashboardTraces({
      projectId,
      limit: TRACE_LIMIT,
    });
    const rows: EntityMetricRow[] = [];
    for (const trace of traces) {
      const score = extract(trace);
      if (Number.isFinite(score))
        rows.push({ updatedAt: trace.startTime, score });
    }
    return { rows, error: null };
  } catch (error) {
    return {
      rows: [],
      error:
        error instanceof Error ? error.message : "Failed to load trace data",
    };
  }
}

function toNumber(metric: ObservabilityMetricResult): number | null {
  if (typeof metric.value === "number" && Number.isFinite(metric.value)) {
    return metric.value;
  }
  if (typeof metric.score === "number" && Number.isFinite(metric.score)) {
    return metric.score;
  }
  return null;
}

export function applyAggregation(
  values: number[],
  aggregation: DashboardAggregation,
): number | null {
  if (values.length === 0) return null;

  switch (aggregation) {
    case "count":
      return values.length;
    case "sum":
      return round(values.reduce((sum, value) => sum + value, 0));
    case "minimum":
      return round(Math.min(...values));
    case "maximum":
      return round(Math.max(...values));
    case "average":
    default:
      return round(
        values.reduce((sum, value) => sum + value, 0) / values.length,
      );
  }
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}

function dayLabel(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function matchesMetric(
  metric: ObservabilityMetricResult,
  metricKey: string,
  metricName: string,
) {
  const key = metric.metric.trim().toLowerCase();
  const wantedKey = metricKey.trim().toLowerCase();
  const wantedName = metricName.trim().toLowerCase();
  return (
    key === wantedKey ||
    key === wantedName ||
    key.replace(/[_\s-]+/g, "") === wantedKey.replace(/[_\s-]+/g, "") ||
    key.replace(/[_\s-]+/g, "") === wantedName.replace(/[_\s-]+/g, "")
  );
}

type ProjectMetricRows = {
  rows: EntityMetricRow[];
  error: string | null;
};

async function loadProjectMetricRows(
  projectId: string,
  lookup: MetricLookup,
  metricName: string,
): Promise<ProjectMetricRows> {
  const extract = telemetryExtractor(lookup, metricName);
  if (extract && (!lookup.level || lookup.level === "trace")) {
    return loadTelemetryRows(projectId, extract);
  }

  const levels = lookup.level ? [lookup.level] : [...LEVELS];
  const rows: EntityMetricRow[] = [];
  const errors: string[] = [];

  for (const level of levels) {
    try {
      const results = await fetchObservabilityMetricResults(projectId, level);
      for (const result of results) {
        const match = result.metrics.find((metric) =>
          matchesMetric(metric, lookup.metricKey, metricName),
        );
        if (!match) continue;
        const score = toNumber(match);
        if (score === null) continue;
        rows.push({ updatedAt: result.updatedAt, score });
      }
      if (rows.length > 0 && lookup.level) break;
    } catch (error) {
      errors.push(
        error instanceof Error
          ? error.message
          : "Failed to load metric results",
      );
    }
  }

  const failedEverywhere = errors.length === levels.length;
  return {
    rows,
    error: rows.length === 0 && failedEverywhere ? errors[0] : null,
  };
}

function bucketByDay(
  rows: EntityMetricRow[],
  aggregation: DashboardAggregation,
): Map<string, number> {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    const label = dayLabel(row.updatedAt);
    const current = groups.get(label) ?? [];
    current.push(row.score);
    groups.set(label, current);
  }

  const out = new Map<string, number>();
  for (const [label, values] of groups) {
    const aggregated = applyAggregation(values, aggregation);
    if (aggregated !== null) out.set(label, aggregated);
  }
  return out;
}

function sortedLabels(labels: Iterable<string>) {
  return Array.from(new Set(labels)).sort((left, right) => {
    const leftDate = Date.parse(`${left} 2000`);
    const rightDate = Date.parse(`${right} 2000`);
    if (!Number.isNaN(leftDate) && !Number.isNaN(rightDate)) {
      return leftDate - rightDate;
    }
    return left.localeCompare(right);
  });
}

export async function loadDashboardMetricSeries(input: {
  projects: ProjectSeriesInput[];
  metricKey: string;
  metricName: string;
  level?: "span" | "trace" | "session";
  aggregation: DashboardAggregation;
  analysisMode: DashboardAnalysisMode;
}): Promise<MetricSeriesResult> {
  if (input.projects.length === 0) {
    return {
      points: [],
      summary: null,
      seriesKeys: [],
      seriesLabels: {},
      seriesSummaries: {},
      projectStatuses: [],
      source: "empty",
      detail: "Select at least one project.",
    };
  }

  const perProject = await Promise.all(
    input.projects.map(async (project) => {
      const { rows, error } = await loadProjectMetricRows(
        project.projectId,
        { metricKey: input.metricKey, level: input.level },
        input.metricName,
      );
      return {
        project,
        rows,
        error,
        byDay: bucketByDay(rows, input.aggregation),
        summary: applyAggregation(
          rows.map((row) => row.score),
          input.aggregation,
        ),
      };
    }),
  );

  const projectStatuses = perProject.map<ProjectMetricStatus>((entry) => ({
    projectId: entry.project.projectId,
    name: entry.project.name,
    status: entry.error ? "error" : entry.rows.length > 0 ? "ok" : "no-data",
    detail: entry.error ?? undefined,
  }));

  const withData = perProject.filter((entry) => entry.rows.length > 0);
  if (withData.length === 0) {
    const failed = projectStatuses.filter(
      (status) => status.status === "error",
    );
    return {
      points: [],
      summary: null,
      seriesKeys: [],
      seriesLabels: {},
      seriesSummaries: {},
      projectStatuses,
      source: "empty",
      detail:
        failed.length > 0
          ? `Failed to load metric values for ${failed.map((status) => status.name).join(", ")}.`
          : "No scored results found for this metric in the selected projects.",
    };
  }

  if (input.analysisMode === "combine") {
    const dayValues = new Map<string, number[]>();
    for (const entry of withData) {
      for (const [label, value] of entry.byDay) {
        const current = dayValues.get(label) ?? [];
        current.push(value);
        dayValues.set(label, current);
      }
    }

    const labels = sortedLabels(dayValues.keys());
    const points = labels.map((label) => {
      const aggregated = applyAggregation(
        dayValues.get(label) ?? [],
        input.aggregation,
      );
      return {
        label,
        Combined: aggregated ?? 0,
      };
    });

    const allScores = withData.flatMap((entry) =>
      entry.rows.map((row) => row.score),
    );
    const summary = applyAggregation(allScores, input.aggregation);
    return {
      points,
      summary,
      seriesKeys: ["Combined"],
      seriesLabels: { Combined: "Combined" },
      seriesSummaries: summary === null ? {} : { Combined: summary },
      projectStatuses,
      source: "live",
    };
  }

  const labels = sortedLabels(
    withData.flatMap((entry) => Array.from(entry.byDay.keys())),
  );
  const seriesKeys = withData.map((entry) => entry.project.projectId);
  const seriesLabels: Record<string, string> = {};
  for (const entry of withData) {
    seriesLabels[entry.project.projectId] = entry.project.name;
  }

  const points = labels.map((label) => {
    const point: MetricSeriesPoint = { label };
    for (const entry of withData) {
      const value = entry.byDay.get(label);
      if (value !== undefined) {
        point[entry.project.projectId] = value;
      }
    }
    return point;
  });

  const seriesSummaries: Record<string, number> = {};
  for (const entry of withData) {
    if (entry.summary !== null) {
      seriesSummaries[entry.project.projectId] = entry.summary;
    }
  }

  return {
    points,
    summary: applyAggregation(
      Object.values(seriesSummaries),
      input.aggregation === "count" ? "sum" : input.aggregation,
    ),
    seriesKeys,
    seriesLabels,
    seriesSummaries,
    projectStatuses,
    source: "live",
  };
}

export function parseMetricLookup(
  metricId: string,
  metricName: string,
): MetricLookup {
  const levelMatch = /^(span|trace|session):(.+)$/i.exec(metricId);
  if (levelMatch) {
    return {
      level: levelMatch[1].toLowerCase() as "span" | "trace" | "session",
      metricKey: levelMatch[2],
    };
  }
  return { metricKey: metricName || metricId };
}
