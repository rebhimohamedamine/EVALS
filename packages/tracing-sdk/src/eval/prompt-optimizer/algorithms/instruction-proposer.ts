import type { Golden } from "../types";
import type { Prompt } from "../prompt";
import type { Rewriter } from "../rewriter";
import type { Random } from "../random";
import { sequenceSimilarity } from "../utils";

/** Tips used by DeepEval MIPROv2 InstructionProposer for diversity. */
export const INSTRUCTION_TIPS = [
  "Be concise and direct",
  "Use step-by-step reasoning",
  "Focus on clarity and precision",
  "Consider edge cases and exceptions",
  "Emphasize the required output format",
  "Prefer short answers when possible",
  "Stay faithful to the provided context",
  "Avoid unnecessary preamble",
  "Call out ambiguity explicitly",
  "Use examples only when they help",
  "Prioritize correctness over style",
  "Keep terminology consistent",
  "Make constraints easy to verify",
  "Handle empty or noisy inputs gracefully",
  "Prefer deterministic wording",
] as const;

export class InstructionProposer {
  constructor(private readonly rewriter: Rewriter) {}

  async propose(params: {
    prompt: Prompt;
    goldens: Golden[];
    count: number;
    random?: Random;
  }): Promise<string[]> {
    const labels = Array.from(
      new Set(
        params.goldens.map((golden) => golden.groundTruth).filter(Boolean),
      ),
    ).slice(0, 12);
    const examples = params.goldens
      .slice(0, 5)
      .map(
        (golden) => `Input: ${golden.input}\nExpected: ${golden.groundTruth}`,
      )
      .join("\n\n");

    const tipCount = Math.max(0, params.count - 1);
    const tips = params.random
      ? params.random.shuffle([...INSTRUCTION_TIPS]).slice(0, tipCount)
      : INSTRUCTION_TIPS.slice(0, tipCount);

    const proposals: string[] = [];
    for (const tip of tips) {
      const lines = await this.rewriter.propose(
        1,
        [
          "Improve a prompt for an eval dataset.",
          `Variation tip: ${tip}`,
          labels.length > 0
            ? `Observed labels/outputs: ${labels.join(", ")}`
            : "",
          examples ? `Dataset examples:\n${examples}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
        params.prompt,
      );
      for (const line of lines) {
        if (!line.trim()) continue;
        if (
          proposals.some((existing) => sequenceSimilarity(existing, line) > 0.9)
        ) {
          continue;
        }
        proposals.push(line.trim());
      }
      if (proposals.length >= tipCount) break;
    }

    // Fallback: one bulk propose if tips produced nothing
    if (proposals.length === 0) {
      return this.rewriter.propose(
        params.count,
        [
          "Improve a prompt for an eval dataset.",
          labels.length > 0
            ? `Observed labels/outputs: ${labels.join(", ")}`
            : "",
          examples ? `Dataset examples:\n${examples}` : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
        params.prompt,
      );
    }

    return proposals.slice(0, tipCount);
  }
}
