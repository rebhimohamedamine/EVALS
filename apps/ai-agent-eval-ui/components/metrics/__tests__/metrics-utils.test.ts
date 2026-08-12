import { describe, expect, it } from "vitest";

import {
  buildExamplePrompt,
  buildMetricUsageSnippet,
  isLlmMetricType,
  metricBucketFor,
} from "@/components/metrics/metrics-utils";
import type { DashboardMetricItem } from "@/types/observability";

function metric(overrides: Partial<DashboardMetricItem>): DashboardMetricItem {
  return {
    id: "execution_accuracy",
    name: "Execution Accuracy",
    description: "Compare SQL execution results",
    type: "Code",
    level: "SQL",
    tags: ["sql"],
    projectCount: null,
    owner: null,
    ownerInitials: null,
    updatedAt: null,
    prompt: null,
    rubric: null,
    model: null,
    judgeCount: null,
    stepByStepReasoning: null,
    definitionSource: "apps/ai-agent-eval/src/application/metric-router.ts",
    selectionStorage: null,
    requiredInputs: ["Predicted SQL", "Gold SQL"],
    scoringMethod: "Execute both queries and compare result sets",
    passCondition: "Score passes when it is at least 1.0.",
    rubricId: null,
    rubricVersion: null,
    runtimeInputs: ["Predicted SQL", "Gold SQL"],
    ...overrides,
  };
}

describe("isLlmMetricType", () => {
  it("treats only LLM as judge metrics", () => {
    expect(isLlmMetricType("LLM")).toBe(true);
    expect(isLlmMetricType("Code")).toBe(false);
  });
});

describe("metricBucketFor", () => {
  it("maps catalog levels to evalSuite buckets", () => {
    expect(metricBucketFor(metric({ level: "SQL" }))).toBe("sql");
    expect(metricBucketFor(metric({ id: "latency_ms", level: "Span" }))).toBe("span");
    expect(metricBucketFor(metric({ id: "bird_soft_f1", level: "Trace" }))).toBe("trace");
  });
});

describe("buildMetricUsageSnippet", () => {
  it("builds an evalSuite call-site for any agent", () => {
    const snippet = buildMetricUsageSnippet(metric({}));
    expect(snippet).toContain('from "@evals/tracing-sdk/eval"');
    expect(snippet).toContain('metrics: { sql: ["execution_accuracy"] }');
    expect(snippet).toContain("agent: async (input) => myAgent.run(input)");
    expect(snippet).not.toContain("scoreExecutionAccuracy");
    expect(snippet).not.toContain("scorer_fn");
  });
});

describe("buildExamplePrompt", () => {
  it("uses the call-site snippet for code metrics", () => {
    const prompt = buildExamplePrompt(metric({}));
    expect(prompt).toContain("evalSuite");
  });

  it("builds a judge prompt for LLM metrics", () => {
    const prompt = buildExamplePrompt(
      metric({
        id: "faithfulness",
        name: "faithfulness",
        type: "LLM",
        prompt: "Check groundedness",
      }),
    );
    expect(prompt).toContain("evaluation judge");
    expect(prompt).toContain("Check groundedness");
  });
});
