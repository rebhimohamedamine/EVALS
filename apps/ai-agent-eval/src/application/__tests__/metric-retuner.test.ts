import { describe, expect, it } from "vitest";
import type { AdaptiveMetricVersion } from "../../domain/adaptive-metric";
import type { MetricFeedback } from "../../domain/metric-feedback";
import { isReadyForRetune, RETUNE_MIN_FEEDBACK } from "../../domain/metric-retune";
import { MetricRetuner } from "../../application/metric-retuner";

describe("metric-retune domain", () => {
  it("requires minimum feedback with mixed verdicts", () => {
    expect(
      isReadyForRetune({
        total: RETUNE_MIN_FEEDBACK,
        agree: 2,
        disagree: 3,
      }),
    ).toBe(true);
    expect(
      isReadyForRetune({
        total: RETUNE_MIN_FEEDBACK,
        agree: RETUNE_MIN_FEEDBACK,
        disagree: 0,
      }),
    ).toBe(false);
  });
});

describe("MetricRetuner heuristic mode", () => {
  const activeVersion: AdaptiveMetricVersion = {
    id: "version-1",
    metricId: "metric-1",
    version: 1,
    status: "active",
    systemPrompt: "You are a judge.",
    criteriaPrompt: "Score faithfulness from 0 to 1.",
    evaluationMethod: "rubric",
    fewShotExamples: [],
    parentVersionId: null,
    feedbackCount: 0,
    createdBy: "system",
    createdAt: new Date().toISOString(),
    activatedAt: new Date().toISOString(),
  };

  const feedback: MetricFeedback[] = [
    {
      id: "f1",
      projectId: "p1",
      metricName: "faithfulness",
      sourceType: "observability",
      sourceId: "stream-1",
      entityLevel: "trace",
      entityId: "trace-1",
      automatedScore: 0.2,
      automatedReason: "Missing facts.",
      verdict: "disagree",
      qualitativeFeedback: "The answer included all required facts.",
      suggestedScore: 0.9,
      reviewerId: "r1",
      createdAt: new Date().toISOString(),
    },
    {
      id: "f2",
      projectId: "p1",
      metricName: "faithfulness",
      sourceType: "observability",
      sourceId: "stream-1",
      entityLevel: "trace",
      entityId: "trace-2",
      automatedScore: 0.8,
      automatedReason: "Mostly correct.",
      verdict: "agree",
      reviewerId: "r1",
      createdAt: new Date().toISOString(),
    },
  ];

  it("incorporates disagree corrections into criteria", async () => {
    const retuner = new MetricRetuner();
    const proposal = await retuner.propose({
      metricName: "faithfulness",
      activeVersion,
      feedback,
    });

    expect(proposal.mode).toBe("heuristic");
    expect(proposal.criteriaPrompt).toContain("Human reviewer corrections");
    expect(proposal.criteriaPrompt).toContain("included all required facts");
    expect(proposal.fewShotExamples).toHaveLength(2);
    expect(proposal.changelog).toContain("2 feedback items");
  });
});
