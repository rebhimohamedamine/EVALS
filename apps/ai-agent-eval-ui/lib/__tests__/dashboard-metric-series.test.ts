import { beforeEach, describe, expect, it, vi } from "vitest";

import { fetchDashboardTraces } from "@/lib/api/dashboard";
import { fetchObservabilityMetricResults } from "@/lib/api/evaluation";
import { loadDashboardMetricSeries } from "@/lib/dashboard-metric-data";

vi.mock("@/lib/api/evaluation", () => ({
  fetchObservabilityMetricResults: vi.fn(),
}));

vi.mock("@/lib/api/dashboard", () => ({
  fetchDashboardTraces: vi.fn(),
}));

const fetchTraces = vi.mocked(fetchDashboardTraces);
const fetchResults = vi.mocked(fetchObservabilityMetricResults);

function scored(score: number) {
  return [
    {
      projectId: "p",
      level: "trace" as const,
      entityId: "e",
      updatedAt: "2026-01-02T00:00:00Z",
      metrics: [{ metric: "helpfulness", score }],
    },
  ];
}

const baseInput = {
  metricKey: "helpfulness",
  metricName: "Helpfulness",
  level: "trace" as const,
  aggregation: "average" as const,
  analysisMode: "compare" as const,
};

describe("loadDashboardMetricSeries", () => {
  beforeEach(() => {
    fetchResults.mockReset();
    fetchTraces.mockReset();
  });

  it("computes telemetry metrics like latency and total tokens from traces", async () => {
    fetchTraces.mockResolvedValue([
      {
        startTime: "2026-01-02T00:00:00Z",
        durationMs: 100,
        tokens: { total: 10 },
        status: "ok",
      },
      {
        startTime: "2026-01-02T01:00:00Z",
        durationMs: 300,
        tokens: { total: 30 },
        status: "error",
      },
    ] as never);

    const latency = await loadDashboardMetricSeries({
      ...baseInput,
      metricKey: "latency_ms",
      metricName: "Latency",
      projects: [{ projectId: "a", name: "A" }],
    });
    expect(latency.seriesSummaries).toEqual({ a: 200 });

    const tokens = await loadDashboardMetricSeries({
      ...baseInput,
      metricKey: "total_tokens",
      metricName: "Total tokens",
      aggregation: "sum",
      projects: [{ projectId: "a", name: "A" }],
    });
    expect(tokens.seriesSummaries).toEqual({ a: 40 });

    const errors = await loadDashboardMetricSeries({
      ...baseInput,
      metricKey: "error_rate",
      metricName: "Error rate",
      projects: [{ projectId: "a", name: "A" }],
    });
    expect(errors.seriesSummaries).toEqual({ a: 0.5 });
    expect(fetchResults).not.toHaveBeenCalled();
  });

  it("keys series by project id so same-named projects stay separate", async () => {
    fetchResults.mockImplementation(
      async (projectId) => scored(projectId === "a" ? 1 : 3) as never,
    );

    const result = await loadDashboardMetricSeries({
      ...baseInput,
      projects: [
        { projectId: "a", name: "Same" },
        { projectId: "b", name: "Same" },
      ],
    });

    expect(result.seriesKeys).toEqual(["a", "b"]);
    expect(result.seriesSummaries).toEqual({ a: 1, b: 3 });
    expect(result.seriesLabels).toEqual({ a: "Same", b: "Same" });
  });

  it("reports projects without data or with errors instead of dropping them", async () => {
    fetchResults.mockImplementation(async (projectId) => {
      if (projectId === "denied") throw new Error("forbidden");
      if (projectId === "empty") return [] as never;
      return scored(2) as never;
    });

    const result = await loadDashboardMetricSeries({
      ...baseInput,
      projects: [
        { projectId: "ok", name: "Ok" },
        { projectId: "empty", name: "Empty" },
        { projectId: "denied", name: "Denied" },
      ],
    });

    expect(result.seriesKeys).toEqual(["ok"]);
    expect(result.projectStatuses).toEqual([
      { projectId: "ok", name: "Ok", status: "ok" },
      { projectId: "empty", name: "Empty", status: "no-data" },
      {
        projectId: "denied",
        name: "Denied",
        status: "error",
        detail: "forbidden",
      },
    ]);
  });

  it("explains failures when every project errors", async () => {
    fetchResults.mockRejectedValue(new Error("boom"));

    const result = await loadDashboardMetricSeries({
      ...baseInput,
      projects: [{ projectId: "a", name: "A" }],
    });

    expect(result.source).toBe("empty");
    expect(result.detail).toContain("Failed to load");
  });
});
