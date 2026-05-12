import type { OptimizerModel, MutationConfig } from "./types";
import { Prompt } from "./prompt";
import { Random } from "./random";

export class Rewriter {
  private readonly random: Random;

  constructor(
    private readonly optimizerModel: OptimizerModel,
    private readonly config: MutationConfig = {},
  ) {
    this.random = new Random(this.config.seed ?? 1);
  }

  async rewrite(prompt: Prompt, instruction?: string): Promise<Prompt> {
    const rewritten = await this.optimizerModel.generate(
      [
        "Rewrite the prompt below to improve evaluation score.",
        "Preserve all template variables exactly, including {{input}}.",
        "Return only the rewritten prompt text. Do not wrap it in markdown.",
        "",
        `Mutation instruction: ${instruction ?? this.defaultInstruction()}`,
        "",
        "Prompt:",
        prompt.toText(),
      ].join("\n"),
    );

    return prompt.cloneWithText(this.clean(rewritten));
  }

  async propose(count: number, task: string, prompt: Prompt): Promise<string[]> {
    const raw = await this.optimizerModel.generate(
      [
        `Propose ${count} distinct prompt instructions for this task.`,
        "Return one instruction per line. No numbering is required.",
        "",
        `Task: ${task}`,
        "",
        "Current prompt:",
        prompt.toText(),
      ].join("\n"),
    );

    const proposals = raw
      .split("\n")
      .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
      .filter(Boolean);

    return proposals.length > 0 ? proposals.slice(0, count) : [raw.trim()];
  }

  private clean(text: string): string {
    const maxChars = this.config.maxChars ?? 8000;
    return text
      .trim()
      .replace(/^```(?:text|prompt)?/i, "")
      .replace(/```$/i, "")
      .trim()
      .slice(0, maxChars);
  }

  private defaultInstruction(): string {
    const choices = [
      "Make the prompt more explicit and robust.",
      "Clarify the output format and constraints.",
      "Improve classification boundaries and edge-case handling.",
      "Reduce ambiguity while preserving concise behavior.",
    ];
    return this.random.pick(choices);
  }
}
