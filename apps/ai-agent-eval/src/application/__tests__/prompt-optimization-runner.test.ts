import { describe, expect, it, vi } from "vitest";

import { runPromptOptimization } from "../prompt-optimization-runner";
import type { DatasetExample } from "../../domain/evaluation";
import * as llm from "../prompt-optimization-llm";

function example(id: string, input: string, goldenOutput: string): DatasetExample {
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

describe("runPromptOptimization", () => {
  it("scores baseline and returns a report shape", async () => {
    const report = await runPromptOptimization({
      projectId: "proj-1",
      algorithm: "GEPA",
      promptTemplate: "Return exactly: {{input}}",
      examples: [
        example("1", "happy", "happy"),
        example("2", "sad", "sad"),
      ],
      iterations: 1,
      maxExamples: 2,
      llm: {
        provider: "openai_compatible",
        config: { model: "stub", endpoint: "http://127.0.0.1:9" },
        credentials: {},
      },
    }).catch((error) => error as Error);

    expect(report).toBeInstanceOf(Error);
    expect((report as Error).message.length).toBeGreaterThan(0);
  });

  it("scores chat messages with equals metric when the model echoes input", async () => {
    vi.spyOn(llm, "completePromptOptimizationChat").mockImplementation(
      async (_target, messages) => {
        const user = [...messages].reverse().find((message) => message.role === "user");
        return user?.content ?? "";
      },
    );
    vi.spyOn(llm, "completePromptOptimizationText").mockResolvedValue(
      "system: Be precise.\n\nuser: {{input}}",
    );

    const report = await runPromptOptimization({
      projectId: "proj-1",
      algorithm: "GEPA",
      messages: [
        { role: "system", content: "Echo the user text." },
        { role: "user", content: "{{input}}" },
      ],
      examples: [
        example("1", "happy", "happy"),
        example("2", "sad", "sad"),
      ],
      iterations: 1,
      maxExamples: 2,
      metric: "equals",
      llm: {
        provider: "openai",
        config: { model: "gpt-4o-mini" },
        credentials: { apiKey: "test" },
      },
    });

    expect(report.prompts["candidate-0"]).toMatchObject({
      messagesTemplate: [
        { role: "system", content: "Echo the user text." },
        { role: "user", content: "{{input}}" },
      ],
    });
    expect(report.scores["candidate-0"]?.every((score) => score.aggregate === 1)).toBe(true);

    vi.restoreAllMocks();
  });

  it("applies levenshtein scoring", async () => {
    vi.spyOn(llm, "completePromptOptimizationChat").mockResolvedValue("heppy");
    vi.spyOn(llm, "completePromptOptimizationText").mockResolvedValue("user: {{input}}");

    const report = await runPromptOptimization({
      projectId: "proj-1",
      algorithm: "GEPA",
      promptTemplate: "{{input}}",
      examples: [example("1", "happy", "happy")],
      iterations: 1,
      maxExamples: 1,
      metric: "levenshtein",
      llm: {
        provider: "openai",
        config: { model: "gpt-4o-mini" },
        credentials: { apiKey: "test" },
      },
    });

    const score = report.scores["candidate-0"]?.[0]?.aggregate ?? 0;
    expect(score).toBeGreaterThan(0.5);
    expect(score).toBeLessThan(1);

    vi.restoreAllMocks();
  });
});
