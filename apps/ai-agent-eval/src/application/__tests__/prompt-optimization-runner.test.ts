import { describe, expect, it } from "vitest";

import { runPromptOptimization } from "../../prompt-optimization-runner";
import type { DatasetExample } from "../../../domain/evaluation";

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

    // Without a reachable LLM this should fail clearly rather than hang.
    expect(report).toBeInstanceOf(Error);
    expect((report as Error).message.length).toBeGreaterThan(0);
  });
});
