import {
  fetchObservabilityMetricResults,
  type ObservabilityMetricResult,
} from "@/lib/api/evaluation";
import type {
  DashboardAggregation,
  DashboardAnalysisMode,
} from "@/types/dashboard-record";

export type MetricSeriesPoint = {
  label: string;
  [seriesKey: string]: string | number;
};

export type MetricSeriesResult = {
  points: MetricSeriesPoint[];
  summary: number | null;
  seriesKeys: string[];
  seriesSummaries: Record<string, number>;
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
      return round(values.reduce((sum, value) => sum + value, 0) / values.length);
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

function matchesMetric(metric: ObservabilityMetricResult, metricKey: string, metricName: string) {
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

async function loadProjectMetricRows(
  projectId: string,
  lookup: MetricLookup,
  metricName: string,
): Promise<EntityMetricRow[]> {
  const levels = lookup.level ? [lookup.level] : [...LEVELS];
  const rows: EntityMetricRow[] = [];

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
    } catch {
      // Keep scanning other levels / projects.
    }
  }

  return rows;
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
      seriesSummaries: {},
      source: "empty",
      detail: "Select at least one project.",
    };
  }

  const perProject = await Promise.all(
    input.projects.map(async (project) => {
      const rows = await loadProjectMetricRows(
        project.projectId,
        { metricKey: input.metricKey, level: input.level },
        input.metricName,
      );
      return {
        project,
        rows,
        byDay: bucketByDay(rows, input.aggregation),
        summary: applyAggregation(
          rows.map((row) => row.score),
          input.aggregation,
        ),
      };
    }),
  );

  const withData = perProject.filter((entry) => entry.rows.length > 0);
  if (withData.length === 0) {
    return {
      points: [],
      summary: null,
      seriesKeys: [],
      seriesSummaries: {},
      source: "empty",
      detail: "No scored results found for this metric in the selected projects.",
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
      const aggregated = applyAggregation(dayValues.get(label) ?? [], input.aggregation);
      return {
        label,
        Combined: aggregated ?? 0,
      };
    });

    const allScores = withData.flatMap((entry) => entry.rows.map((row) => row.score));
    const summary = applyAggregation(allScores, input.aggregation);
    return {
      points,
      summary,
      seriesKeys: ["Combined"],
      seriesSummaries: summary === null ? {} : { Combined: summary },
      source: "live",
    };
  }

  const labels = sortedLabels(withData.flatMap((entry) => Array.from(entry.byDay.keys())));
  const seriesKeys = withData.map((entry) => entry.project.name);
  const points = labels.map((label) => {
    const point: MetricSeriesPoint = { label };
    for (const entry of withData) {
      const value = entry.byDay.get(label);
      if (value !== undefined) {
        point[entry.project.name] = value;
      }
    }
    return point;
  });

  const seriesSummaries: Record<string, number> = {};
  for (const entry of withData) {
    if (entry.summary !== null) {
      seriesSummaries[entry.project.name] = entry.summary;
    }
  }

  const summaries = Object.values(seriesSummaries);

  return {
    points,
    summary: applyAggregation(
      summaries,
      input.aggregation === "count" ? "sum" : input.aggregation,
    ),
    seriesKeys,
    seriesSummaries,
    source: "live",
  };
}

export function parseMetricLookup(metricId: string, metricName: string): MetricLookup {
  const levelMatch = /^(span|trace|session):(.+)$/i.exec(metricId);
  if (levelMatch) {
    return {
      level: levelMatch[1].toLowerCase() as "span" | "trace" | "session",
      metricKey: levelMatch[2],
    };
  }
  return { metricKey: metricName || metricId };
}
