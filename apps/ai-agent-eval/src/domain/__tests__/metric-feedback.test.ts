import { describe, expect, it } from "vitest";
import { createMetricFeedbackSchema } from "../metric-feedback";

describe("createMetricFeedbackSchema", () => {
  const base = {
    projectId: "qwery-core",
    metricName: "faithfulness",
    sourceType: "observability" as const,
    sourceId: "stream-1",
    entityLevel: "trace" as const,
    entityId: "trace-1",
    automatedScore: 0.2,
    automatedLabel: "fail",
    automatedReason: "The answer omitted key facts.",
    reviewerId: "reviewer-1",
  };

  it("accepts agree without qualitative feedback", () => {
    const parsed = createMetricFeedbackSchema.parse({
      ...base,
      verdict: "agree",
    });
    expect(parsed.verdict).toBe("agree");
  });

  it("requires qualitative feedback on disagree", () => {
    expect(() =>
      createMetricFeedbackSchema.parse({
        ...base,
        verdict: "disagree",
      }),
    ).toThrow();
  });

  it("accepts disagree with rationale", () => {
    const parsed = createMetricFeedbackSchema.parse({
      ...base,
      verdict: "disagree",
      qualitativeFeedback: "The answer was actually correct.",
      suggestedScore: 0.9,
    });
    expect(parsed.qualitativeFeedback).toContain("correct");
  });
});
