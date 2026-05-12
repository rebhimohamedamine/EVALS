import type { Golden } from "../types";
import type { Prompt } from "../prompt";
import type { Rewriter } from "../rewriter";

export class InstructionProposer {
  constructor(private readonly rewriter: Rewriter) {}

  async propose(params: {
    prompt: Prompt;
    goldens: Golden[];
    count: number;
  }): Promise<string[]> {
    const labels = Array.from(
      new Set(params.goldens.map((golden) => golden.groundTruth).filter(Boolean)),
    ).slice(0, 12);
    const examples = params.goldens
      .slice(0, 5)
      .map(
        (golden) =>
          `Input: ${golden.input}\nExpected: ${golden.groundTruth}`,
      )
      .join("\n\n");

    return this.rewriter.propose(
      params.count,
      [
        "Improve a prompt for an eval dataset.",
        labels.length > 0 ? `Observed labels/outputs: ${labels.join(", ")}` : "",
        examples ? `Dataset examples:\n${examples}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      params.prompt,
    );
  }
}
