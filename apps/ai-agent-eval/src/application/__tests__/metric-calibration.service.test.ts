import { describe, expect, it } from "vitest";
import { isLlmJudgeMetric, LLM_JUDGE_METRIC_NAMES } from "../../rubrics/llm-judge-seeds";
import { MetricCalibrationService } from "../metric-calibration.service";

describe("isLlmJudgeMetric", () => {
  it("recognizes LLM judge metrics", () => {
    expect(isLlmJudgeMetric("faithfulness")).toBe(true);
    expect(isLlmJudgeMetric("sql_exact_match")).toBe(false);
  });

  it("lists known metrics", () => {
    expect(LLM_JUDGE_METRIC_NAMES).toContain("faithfulness");
  });
});

describe("MetricCalibrationService", () => {
  it("builds dashboard entries for LLM judge metrics", async () => {
    const feedbackService = {
      summary: async () => ({
        metricName: "faithfulness",
        total: 2,
        agree: 1,
        disagree: 1,
        readyForRetune: false,
      }),
      list: async () => [],
    };
    const adaptiveMetricService = {
      getOrCreate: async () => ({
        id: "metric-1",
        name: "faithfulness",
        activeVersion: null,
      }),
      listVersions: async () => [],
    };
    const recalculationStore = {
      list: async () => [],
    };

    const service = new MetricCalibrationService(
      feedbackService as never,
      adaptiveMetricService as never,
      recalculationStore as never,
    );

    const dashboard = await service.dashboard("demo");
    const faithfulness = dashboard.metrics.find((row) => row.metricName === "faithfulness");
    expect(faithfulness).toBeDefined();
    expect(faithfulness?.agreementRate).toBe(0.5);
  });
});
