import { describe, expect, it } from "vitest";

import {
  buildBriefingBullets,
  buildProjectActivity,
  buildTraceDayBuckets,
  greetingFromEmail,
} from "@/lib/project-activity";
import {
  buildActivityTimeline,
  buildOverviewMetrics,
  buildWorkspaceOverview,
} from "@/lib/project-overview";
import type { BuildProjectActivityInput } from "@/lib/project-activity";

const NOW = Date.parse("2026-08-18T12:00:00.000Z");

function baseInput(
  overrides: Partial<BuildProjectActivityInput> = {},
): BuildProjectActivityInput {
  const recentAt = new Date(NOW - 2 * 3_600_000).toISOString();

  return {
    projectId: "qwery-core",
    testRunSeries: [
      {
        id: "series-1",
        identifier: "support-agent",
        projectId: "qwery-core",
        turnType: "single-turn",
        sourceType: "dataset",
        datasetId: "ds-1",
        datasetName: "Support set",
        benchmark: null,
        latestVersion: 1,
        versionCount: 1,
        latest: {
          runId: "run-1",
          version: 1,
          agentVersion: "gpt-4.1",
          origin: "evaluation",
          status: "completed",
          createdAt: recentAt,
          completedAt: recentAt,
          totalCases: 10,
          passedCases: 9,
          failedCases: 1,
          passRate: 0.9,
          avgScore: 0.92,
          metricScores: {},
          avgLatencyMs: 100,
          isComplete: true,
          completedCases: 10,
          datasetSize: 10,
        },
        versions: [
          {
            runId: "run-1",
            version: 1,
            agentVersion: "gpt-4.1",
            origin: "evaluation",
            status: "completed",
            createdAt: recentAt,
            completedAt: recentAt,
            totalCases: 10,
            passedCases: 9,
            failedCases: 1,
            passRate: 0.9,
            avgScore: 0.92,
            metricScores: {},
            avgLatencyMs: 100,
            isComplete: true,
            completedCases: 10,
            datasetSize: 10,
          },
        ],
      },
    ],
    singleTurnDatasets: [
      {
        id: "ds-1",
        projectId: "qwery-core",
        name: "Support set",
        description: "",
        createdAt: recentAt,
        updatedAt: recentAt,
      },
    ],
    multiTurnDatasets: [],
    prompts: [
      {
        id: "prompt-1",
        alias: "support-agent-system",
        description: "",
        createdAt: recentAt,
        updatedAt: recentAt,
        latestVersion: {
          version: 2,
          committedAt: recentAt,
        },
      },
    ],
    promptOptimizations: [
      {
        id: "opt-1",
        projectId: "qwery-core",
        label: "SQL prompt",
        algorithm: "GEPA",
        bestId: "a",
        goldenCount: 4,
        baselineScore: 0.4,
        bestScore: 0.8,
        createdAt: recentAt,
      },
      {
        id: "opt-2",
        projectId: "qwery-core",
        label: "Demo optimization",
        algorithm: "GEPA",
        bestId: "b",
        goldenCount: 4,
        baselineScore: 0.4,
        bestScore: 0.8,
        createdAt: new Date(NOW - 3_600_000).toISOString(),
      },
      {
        id: "opt-3",
        projectId: "qwery-core",
        label: "Emotion classifier",
        algorithm: "GEPA",
        bestId: "c",
        goldenCount: 4,
        baselineScore: 0.4,
        bestScore: 0.8,
        createdAt: new Date(NOW - 90 * 60_000).toISOString(),
      },
    ],
    experimentRuns: [],
    redTeamRuns: [],
    pipelineRuns: [],
    traceDayBuckets: [
      {
        dayKey: "2026-08-18",
        count: 43,
        latestAt: recentAt,
      },
    ],
    now: NOW,
    ...overrides,
  };
}

describe("project-activity", () => {
  it("builds briefing bullets from last-24h activity", () => {
    const input = baseInput();
    const { recentActivity } = buildProjectActivity(input);
    const bullets = buildBriefingBullets(input, recentActivity);

    expect(recentActivity.length).toBeGreaterThan(0);
    expect(bullets.some((bullet) => bullet.includes("eval run"))).toBe(true);
    expect(bullets.some((bullet) => bullet.includes("dataset"))).toBe(true);
    expect(bullets.some((bullet) => bullet.includes("prompt"))).toBe(true);
    expect(bullets.some((bullet) => bullet.includes("43 traces"))).toBe(true);
    expect(
      recentActivity.every((item) =>
        item.href.includes("/dashboard/projects/qwery-core"),
      ),
    ).toBe(true);
  });

  it("groups traces by day", () => {
    const buckets = buildTraceDayBuckets(
      [
        "2026-08-18T10:00:00.000Z",
        "2026-08-18T11:00:00.000Z",
        "2026-08-17T09:00:00.000Z",
      ],
      NOW,
    );

    expect(buckets).toHaveLength(2);
    expect(buckets.find((bucket) => bucket.dayKey === "2026-08-18")?.count).toBe(2);
  });

  it("derives a first name from email", () => {
    expect(greetingFromEmail("adam-mohamed-2154@example.com")).toBe("Adam");
    expect(greetingFromEmail(undefined)).toBe("there");
  });
});

describe("project-overview", () => {
  it("collapses same-kind events in a timeline bucket", () => {
    const input = baseInput();
    const { recentActivity } = buildProjectActivity(input);
    const timeline = buildActivityTimeline(recentActivity, input.projectId, NOW);
    const today = timeline.find((bucket) => bucket.id === "today");
    const optimizations = today?.groups.find(
      (group) => group.kind === "prompt_optimization",
    );

    expect(optimizations?.items).toHaveLength(3);
    expect(optimizations?.items.map((item) => item.detail)).toEqual([
      "Demo optimization",
      "Emotion classifier",
      "SQL prompt",
    ]);
  });

  it("builds metric cards and a health snapshot", () => {
    const overview = buildWorkspaceOverview(
      baseInput(),
      "adam-mohamed-2154@example.com",
    );

    expect(overview.greetingName).toBe("Adam");
    expect(overview.healthStatus).toBe("healthy");
    expect(overview.snapshot.find((item) => item.id === "score")?.value).toBe(
      "92 / 100",
    );
    expect(overview.metrics.map((metric) => metric.id)).toEqual([
      "traces",
      "experiments",
      "datasets",
      "prompts",
      "benchmarks",
      "red-team",
    ]);
    expect(overview.metrics.find((metric) => metric.id === "traces")?.count).toBe(
      43,
    );
  });

  it("puts older events in last_7_days instead of today", () => {
    const older = new Date(NOW - 3 * 86_400_000).toISOString();
    const metrics = buildOverviewMetrics(
      baseInput({
        promptOptimizations: [],
        experimentRuns: [
          {
            id: "exp-1",
            repositoryId: "repo",
            experimentId: "e1",
            datasetId: "ds-1",
            datasetName: "Support set",
            status: "completed",
            primaryMetric: { name: "score", direction: "higher_is_better" },
            metrics: [],
            variants: [],
            model: null,
            comparison: null,
            execution: { repetitions: 1, caseConcurrency: 1 },
            createdAt: older,
            startedAt: older,
            completedAt: older,
            errorMessage: null,
          },
        ],
      }),
    );

    const { recentActivity } = buildProjectActivity(
      baseInput({
        promptOptimizations: [],
        experimentRuns: [
          {
            id: "exp-1",
            repositoryId: "repo",
            experimentId: "e1",
            datasetId: "ds-1",
            datasetName: "Support set",
            status: "completed",
            primaryMetric: { name: "score", direction: "higher_is_better" },
            metrics: [],
            variants: [],
            model: null,
            comparison: null,
            execution: { repetitions: 1, caseConcurrency: 1 },
            createdAt: older,
            startedAt: older,
            completedAt: older,
            errorMessage: null,
          },
        ],
      }),
    );
    const timeline = buildActivityTimeline(recentActivity, "qwery-core", NOW);
    const lastWeek = timeline.find((bucket) => bucket.id === "last_7_days");

    expect(lastWeek?.groups.some((group) => group.kind === "experiment_run")).toBe(
      true,
    );
    expect(metrics.find((metric) => metric.id === "experiments")?.count).toBe(1);
  });
});
