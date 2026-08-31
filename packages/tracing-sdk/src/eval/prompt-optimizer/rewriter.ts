import type { MutationConfig, OptimizerModel, ScorerDiagnosis } from "./types";
import { Prompt } from "./prompt";
import { Random } from "./random";
import { promptsEquivalent } from "./utils";

export type RewriteResultJson = {
  revisedPrompt: string;
  rationale?: string;
};

export type ProposeResultJson = {
  instructions: string[];
};

export class Rewriter {
  private readonly random: Random;

  constructor(
    private readonly optimizerModel: OptimizerModel,
    private readonly config: MutationConfig = {},
  ) {
    this.random = new Random(this.config.seed ?? 1);
  }

  /**
   * DeepEval-style rewrite driven by `ScorerDiagnosis`.
   * Asks for structured JSON `{ revisedPrompt, rationale? }` with plain-text fallback.
   */
  async rewriteFromDiagnosis(
    oldPrompt: Prompt,
    diagnosis: ScorerDiagnosis,
  ): Promise<Prompt> {
    if (!diagnosis.analysis?.trim()) {
      return oldPrompt;
    }

    const rewritten = await this.optimizerModel.generate(
      [
        "Revise the prompt using the evaluation diagnosis.",
        "Preserve all template variables exactly (e.g. {{input}}).",
        'Return JSON only: {"revisedPrompt":"...","rationale":"..."}',
        "No markdown fences.",
        "",
        "Failures:",
        diagnosis.failures || "(none)",
        "",
        "Successes:",
        diagnosis.successes || "(none)",
        "",
        "Analysis:",
        diagnosis.analysis,
        "",
        "Evaluation snippets:",
        diagnosis.results.join("\n\n---\n\n") || "(none)",
        "",
        "Original prompt:",
        oldPrompt.toText(),
      ].join("\n"),
    );

    const next = oldPrompt.cloneWithText(this.extractRevisedPrompt(rewritten));
    if (promptsEquivalent(oldPrompt, next)) return oldPrompt;
    return next;
  }

  /** @deprecated Prefer rewriteFromDiagnosis for GEPA. Kept for MIPRO propose helpers. */
  async rewrite(prompt: Prompt, instruction?: string): Promise<Prompt> {
    return this.rewriteFromDiagnosis(prompt, {
      failures: "",
      successes: "",
      analysis: instruction ?? this.defaultInstruction(),
      results: [],
    });
  }

  async propose(
    count: number,
    task: string,
    prompt: Prompt,
  ): Promise<string[]> {
    const raw = await this.optimizerModel.generate(
      [
        `Propose ${count} distinct prompt instructions for this task.`,
        `Return JSON only: {"instructions":["..."]}`,
        "Each instruction must be a complete system-style prompt fragment.",
        "No markdown fences.",
        "",
        `Task: ${task}`,
        "",
        "Current prompt:",
        prompt.toText(),
      ].join("\n"),
    );

    const proposals = this.extractInstructions(raw, count);
    return proposals.length > 0 ? proposals : [this.clean(raw)];
  }

  extractRevisedPrompt(raw: string): string {
    const parsed = tryParseJsonObject(raw);
    if (parsed && typeof parsed.revisedPrompt === "string") {
      return this.clean(parsed.revisedPrompt);
    }
    // Tolerate models that return { prompt: "..." }
    if (parsed && typeof parsed.prompt === "string") {
      return this.clean(parsed.prompt);
    }
    return this.clean(raw);
  }

  extractInstructions(raw: string, count: number): string[] {
    const parsed = tryParseJsonObject(raw);
    if (parsed && Array.isArray(parsed.instructions)) {
      return parsed.instructions
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .slice(0, count);
    }
    return raw
      .split("\n")
      .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
      .filter(Boolean)
      .slice(0, count);
  }

  private clean(text: string): string {
    const maxChars = this.config.maxChars ?? 4096;
    return text
      .trim()
      .replace(/^```(?:text|prompt|json)?/i, "")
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

function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/i, "")
    .trim();
  const candidates = [fenced];
  const firstBrace = fenced.indexOf("{");
  const lastBrace = fenced.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(fenced.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}
