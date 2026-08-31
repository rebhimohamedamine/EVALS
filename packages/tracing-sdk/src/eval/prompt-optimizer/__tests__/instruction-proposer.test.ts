import { describe, expect, it, vi } from "vitest";
import { InstructionProposer } from "../algorithms/instruction-proposer";
import { Rewriter } from "../rewriter";
import { Prompt } from "../prompt";
import { Random } from "../random";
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
  it("requests tip-driven variants and returns proposals", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose(["a"]);
    const proposer = new InstructionProposer(rewriter);
    const prompt = new Prompt({ textTemplate: "base" });
    const goldens = [golden("1", "happy"), golden("2", "sad")];

    const result = await proposer.propose({
      prompt,
      goldens,
      count: 3,
      random: new Random(1),
    });

    expect(proposeSpy).toHaveBeenCalled();
    expect(proposeSpy.mock.calls[0]?.[0]).toBe(1);
    expect(String(proposeSpy.mock.calls[0]?.[1])).toContain("Variation tip:");
    expect(result.length).toBeGreaterThan(0);
  });

  it("falls back to a bulk propose when tip proposals are empty", async () => {
    const rewriter = new Rewriter({ generate: vi.fn() });
    const proposeSpy = vi
      .spyOn(rewriter, "propose")
      .mockImplementation(async (count) => {
        // Tip-driven calls request count=1; bulk fallback requests count=params.count
        if (count > 1) return ["fallback-a", "fallback-b"];
        return [];
      });
    const proposer = new InstructionProposer(rewriter);

    const result = await proposer.propose({
      prompt: new Prompt({ textTemplate: "base" }),
      goldens: [],
      count: 2,
      random: new Random(1),
    });

    expect(result).toEqual(["fallback-a", "fallback-b"]);
    expect(proposeSpy).toHaveBeenCalled();
  });

  it("includes observed labels in the tip task when goldens exist", async () => {
    const { rewriter, proposeSpy } = rewriterWithFakePropose(["x"]);
    const proposer = new InstructionProposer(rewriter);

    await proposer.propose({
      prompt: new Prompt({ textTemplate: "base" }),
      goldens: [golden("1", "happy"), golden("2", "sad")],
      count: 2,
      random: new Random(2),
    });

    expect(String(proposeSpy.mock.calls[0]?.[1])).toContain(
      "Observed labels/outputs: happy, sad",
    );
  });
});
