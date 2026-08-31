import { describe, expect, it, vi } from "vitest";

import { runPromptOptimizationSdk } from "../prompt-optimization-sdk-runner";
import type { DatasetExample } from "../../domain/evaluation";
import type { AgentExecutorPort } from "../../domain/ports/agent-executor.port";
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

describe("runPromptOptimizationSdk", () => {
  it("runs GEPA with LLM generation and CaseMetricScorer exact-match", async () => {
    vi.spyOn(llm, "completePromptOptimizationChat").mockImplementation(
      async (_target, messages) => {
        const user = [...messages]
          .reverse()
          .find((message) => message.role === "user");
        const content = user?.content ?? "";
        // Echo the golden input embedded after interpolation of {{input}}.
        if (content.includes("happy")) return "happy";
        if (content.includes("sad")) return "sad";
        return content;
      },
    );
    vi.spyOn(llm, "completePromptOptimizationText").mockResolvedValue(
      "Classify the feeling. Return only the label.\n\nText: {{input}}",
    );

    const report = await runPromptOptimizationSdk(
      {
        projectId: "proj-1",
        algorithm: "GEPA",
        promptTemplate: "Return the label for: {{input}}",
        examples: [example("1", "happy", "happy"), example("2", "sad", "sad")],
        gepa: { iterations: 1, paretoSize: 1, minibatchSize: 2, patience: 1 },
        maxExamples: 2,
        metricPacks: ["exact-match"],
        llm: {
          provider: "openai",
          config: { model: "gpt-4o-mini" },
          credentials: { apiKey: "test" },
        },
        engine: "sdk",
      },
      { caseMetricScorer: new CaseMetricScorer() },
    );

    expect(report.engine).toBe("sdk");
    expect(report.algorithm).toBe("GEPA");
    expect(report.bestId).toBeTruthy();
    expect(report.paretoScores).toBeDefined();
    expect(Object.keys(report.scores).length).toBeGreaterThan(0);
    expect(report.gepa?.iterations).toBe(1);

    vi.restoreAllMocks();
  });

  it("routes connector targets through AgentExecutorPort", async () => {
    const executeAgent = vi.fn(async (input: string) => ({
      output: input.includes("happy")
        ? "happy"
        : input.includes("sad")
          ? "sad"
          : input,
    }));
    const agentExecutor: AgentExecutorPort = { executeAgent };

    vi.spyOn(llm, "completePromptOptimizationText").mockResolvedValue(
      "Label only.\n\n{{input}}",
    );

    const report = await runPromptOptimizationSdk(
      {
        projectId: "proj-1",
        algorithm: "GEPA",
        promptTemplate: "{{input}}",
        examples: [example("1", "happy", "happy"), example("2", "sad", "sad")],
        gepa: { iterations: 1, paretoSize: 1, minibatchSize: 2, patience: 1 },
        maxExamples: 2,
        target: { type: "connector", id: "conn-1" },
        metricPacks: ["exact-match"],
        llm: {
          provider: "openai",
          config: { model: "gpt-4o-mini" },
          credentials: { apiKey: "test" },
        },
        engine: "sdk",
      },
      {
        agentExecutor,
        caseMetricScorer: new CaseMetricScorer(),
      },
    );

    expect(executeAgent).toHaveBeenCalledWith(
      expect.any(String),
      null,
      "conn-1",
    );
    expect(report.engine).toBe("sdk");
    expect(report.target).toEqual({ type: "connector", id: "conn-1" });

    vi.restoreAllMocks();
  });

  it("rejects connector targets without AgentExecutorPort", async () => {
    await expect(
      runPromptOptimizationSdk({
        projectId: "proj-1",
        algorithm: "GEPA",
        promptTemplate: "{{input}}",
        examples: [example("1", "happy", "happy"), example("2", "sad", "sad")],
        gepa: { iterations: 1 },
        target: { type: "connector", id: "conn-1" },
        llm: {
          provider: "openai",
          config: { model: "gpt-4o-mini" },
          credentials: { apiKey: "test" },
        },
      }),
    ).rejects.toThrow(/AgentExecutorPort/);
  });
});
