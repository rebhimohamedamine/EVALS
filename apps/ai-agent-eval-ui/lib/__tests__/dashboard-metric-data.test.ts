import { describe, expect, it } from "vitest";

import { applyAggregation, parseMetricLookup } from "@/lib/dashboard-metric-data";

describe("dashboard-metric-data", () => {
  it("applies aggregations", () => {
    const values = [2, 4, 6, 8];
    expect(applyAggregation(values, "count")).toBe(4);
    expect(applyAggregation(values, "sum")).toBe(20);
    expect(applyAggregation(values, "average")).toBe(5);
    expect(applyAggregation(values, "minimum")).toBe(2);
    expect(applyAggregation(values, "maximum")).toBe(8);
    expect(applyAggregation([], "average")).toBeNull();
  });

  it("parses level-prefixed metric ids", () => {
    expect(parseMetricLookup("trace:action_completion", "Action Completion")).toEqual({
      level: "trace",
      metricKey: "action_completion",
    });
    expect(parseMetricLookup("uuid-1", "Helpfulness")).toEqual({
      metricKey: "Helpfulness",
    });
  });
});
