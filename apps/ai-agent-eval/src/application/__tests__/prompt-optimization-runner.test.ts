import { describe, expect, it, vi } from "vitest";

import { runPromptOptimization } from "../prompt-optimization-sdk-runner";
import type { DatasetExample } from "../../domain/evaluation";
import * as llm from "../prompt-optimization-llm";
import { CaseMetricScorer } from "../case-metric-scorer";

function example(
  id: string,
  input: string,
  goldenOutput: string,
): DatasetExample {
  return {
    id: id as DatasetExample["id"],
    datasetId: "ds-1" as DatasetExample["datasetId"],
    versionId: null,
    input,
    output: null,
    context: null,
    goldenOutput,
    metadata: {},
    createdAt: new Date(),
  };
}

describe("runPromptOptimization (SDK)", () => {
  it("scores chat messages with equals via CaseMetricScorer when the model echoes input", async () => {
    vi.spyOn(llm, "completePromptOptimizationChat").mockImplementation(
      async (_target, messages) => {
        const user = [...messages]
          .reverse()
          .find((message) => message.role === "user");
        const content = user?.content ?? "";
        if (content.includes("happy")) return "happy";
        if (content.includes("sad")) return "sad";
        return content;
      },
    );
    vi.spyOn(llm, "completePromptOptimizationText").mockResolvedValue(
      "system: Be precise.\n\nuser: {{input}}",
    );

    const report = await runPromptOptimization(
      {
        projectId: "proj-1",
        algorithm: "GEPA",
        messages: [
          { role: "system", content: "Echo the user text." },
          { role: "user", content: "{{input}}" },
        ],
        examples: [example("1", "happy", "happy"), example("2", "sad", "sad")],
        gepa: { iterations: 1, paretoSize: 1, minibatchSize: 2, patience: 1 },
        maxExamples: 2,
        metric: "equals",
        llm: {
          provider: "openai",
          config: { model: "gpt-4o-mini" },
          credentials: { apiKey: "test" },
        },
      },
      { caseMetricScorer: new CaseMetricScorer() },
    );

    expect(report.engine).toBe("sdk");
    expect(report.bestId).toBeTruthy();
    expect(Object.keys(report.scores).length).toBeGreaterThan(0);

    vi.restoreAllMocks();
  });
});
