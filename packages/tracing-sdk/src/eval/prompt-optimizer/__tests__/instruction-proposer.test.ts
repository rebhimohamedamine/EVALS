import { describe, expect, it, vi } from "vitest";
import { InstructionProposer } from "../algorithms/instruction-proposer";
import { Rewriter } from "../rewriter";
import { Prompt } from "../prompt";
import type { Golden } from "../../eval-dataset";

function golden(id: string, groundTruth: string): Golden {
  return { id, input: `input-${id}`, groundTruth };
}

function rewriterWithFakePropose(result: string[] = ["proposal"]) {
  const rewriter = new Rewriter({ generate: vi.fn() });
  const proposeSpy = vi.spyOn(rewriter, "propose").mockResolvedValue(result);
  return { rewriter, proposeSpy };
}

describe("InstructionProposer.propose", () => {
  it("builds a task description from unique ground-truth labels and up to 5 examples, then delegates to rewriter.propose", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose(["a", "b"]);
    const proposer = new InstructionProposer(rewriter);
    const prompt = new Prompt({ textTemplate: "base" });
    const goldens = [
      golden("1", "happy"),
      golden("2", "sad"),
      golden("3", "happy"),
    ];

    const result = await proposer.propose({ prompt, goldens, count: 2 });

    expect(proposeSpy).toHaveBeenCalledWith(
      2,
      [
        "Improve a prompt for an eval dataset.",
        "Observed labels/outputs: happy, sad",
        ["Dataset examples:", "Input: input-1\nExpected: happy", "", "Input: input-2\nExpected: sad", "", "Input: input-3\nExpected: happy"].join("\n"),
      ].join("\n\n"),
      prompt,
    );
    expect(result).toEqual(["a", "b"]);
  });

  it("deduplicates ground-truth labels and caps them at 12", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose();
    const proposer = new InstructionProposer(rewriter);
    const prompt = new Prompt({ textTemplate: "base" });
    const goldens = Array.from({ length: 20 }, (_, i) => golden(`${i}`, `label-${i % 3}`));

    await proposer.propose({ prompt, goldens, count: 1 });

    const [, task] = proposeSpy.mock.calls[0]!;
    const labelsLine = (task as string)
      .split("\n\n")
      .find((line) => line.startsWith("Observed labels/outputs:"));

    expect(labelsLine).toBe("Observed labels/outputs: label-0, label-1, label-2");
  });

  it("caps the inline examples at the first 5 goldens even when more are provided", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose();
    const proposer = new InstructionProposer(rewriter);
    const prompt = new Prompt({ textTemplate: "base" });
    const goldens = Array.from({ length: 8 }, (_, i) => golden(`${i}`, `gt-${i}`));

    await proposer.propose({ prompt, goldens, count: 1 });

    const [, task] = proposeSpy.mock.calls[0]!;
    const exampleCount = ((task as string).match(/Input: input-/g) ?? []).length;

    expect(exampleCount).toBe(5);
  });

  it("omits the labels/examples lines entirely when there are no goldens", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose();
    const proposer = new InstructionProposer(rewriter);
    const prompt = new Prompt({ textTemplate: "base" });

    await proposer.propose({ prompt, goldens: [], count: 1 });

    expect(proposeSpy).toHaveBeenCalledWith(
      1,
      "Improve a prompt for an eval dataset.",
      prompt,
    );
  });

  it("filters out falsy ground-truth values when building the labels line", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose();
    const proposer = new InstructionProposer(rewriter);
    const prompt = new Prompt({ textTemplate: "base" });
    const goldens: Golden[] = [
      { id: "1", input: "input-1", groundTruth: "" },
      golden("2", "happy"),
    ];

    await proposer.propose({ prompt, goldens, count: 1 });

    const [, task] = proposeSpy.mock.calls[0]!;
    expect(task).toContain("Observed labels/outputs: happy");
  });
});
