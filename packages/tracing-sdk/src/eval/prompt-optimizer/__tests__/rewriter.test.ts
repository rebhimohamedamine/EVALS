import { describe, expect, it, vi } from "vitest";
import { Rewriter } from "../rewriter";
import { Prompt } from "../prompt";
import type { OptimizerModel } from "../types";

function fakeOptimizerModel(response: string): OptimizerModel {
  return { generate: vi.fn(async () => response) };
}

describe("Rewriter.rewriteFromDiagnosis", () => {
  it("returns the original prompt when analysis is empty", async () => {
    const optimizerModel = fakeOptimizerModel("should not be used");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const result = await rewriter.rewriteFromDiagnosis(prompt, {
      failures: "",
      successes: "",
      analysis: "   ",
      results: [],
    });

    expect(result).toBe(prompt);
    expect(optimizerModel.generate).not.toHaveBeenCalled();
  });

  it("rewrites using diagnosis fields", async () => {
    const optimizerModel = fakeOptimizerModel(
      JSON.stringify({
        revisedPrompt: "Revised {{input}}",
        rationale: "tighter",
      }),
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

    const result = await rewriter.rewriteFromDiagnosis(prompt, {
      failures: "bad format",
      successes: "ok tone",
      analysis: "Tighten the format.",
      results: ["snippet"],
    });

    expect(optimizerModel.generate).toHaveBeenCalledWith(
      expect.stringContaining("Tighten the format."),
    );
    expect(optimizerModel.generate).toHaveBeenCalledWith(
      expect.stringContaining("bad format"),
    );
    expect(optimizerModel.generate).toHaveBeenCalledWith(
      expect.stringContaining("revisedPrompt"),
    );
    expect(result.toText()).toBe("Revised {{input}}");
  });

  it("falls back to plain text when JSON is missing", async () => {
    const optimizerModel = fakeOptimizerModel("Plain revised {{input}}");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

    const result = await rewriter.rewriteFromDiagnosis(prompt, {
      failures: "",
      successes: "",
      analysis: "x",
      results: [],
    });

    expect(result.toText()).toBe("Plain revised {{input}}");
  });
});

describe("Rewriter.rewrite (compat)", () => {
  it("maps instruction into diagnosis analysis", async () => {
    const optimizerModel = fakeOptimizerModel(
      JSON.stringify({ revisedPrompt: "Rewritten prompt text." }),
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

    const result = await rewriter.rewrite(prompt, "Be more concise.");

    expect(optimizerModel.generate).toHaveBeenCalledWith(
      expect.stringContaining("Be more concise."),
    );
    expect(result.toText()).toBe("Rewritten prompt text.");
  });

  it("strips markdown code fences from the model response", async () => {
    const optimizerModel = fakeOptimizerModel(
      "```text\nCleaned instructions here.\n```",
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const result = await rewriter.rewrite(prompt, "x");

    expect(result.toText()).toBe("Cleaned instructions here.");
  });

  it("truncates the response to mutationConfig.maxChars", async () => {
    const optimizerModel = fakeOptimizerModel("0123456789");
    const rewriter = new Rewriter(optimizerModel, { maxChars: 5 });
    const prompt = new Prompt({ textTemplate: "base" });

    const result = await rewriter.rewrite(prompt, "x");

    expect(result.toText()).toBe("01234");
  });
});

describe("Rewriter.propose", () => {
  it("parses JSON instructions arrays", async () => {
    const optimizerModel = fakeOptimizerModel(
      JSON.stringify({
        instructions: [
          "Be precise and return only the label.",
          "Clarify allowed categories.",
        ],
      }),
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const proposals = await rewriter.propose(4, "Classify feelings", prompt);

    expect(proposals).toEqual([
      "Be precise and return only the label.",
      "Clarify allowed categories.",
    ]);
  });

  it("falls back to line-splitting when JSON is missing", async () => {
    const optimizerModel = fakeOptimizerModel(
      [
        "- Be precise and return only the label.",
        "* Clarify allowed categories.",
        "1. Ask for exactly one word.",
        "2) Avoid punctuation in the answer.",
      ].join("\n"),
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const proposals = await rewriter.propose(4, "Classify feelings", prompt);

    expect(proposals).toEqual([
      "Be precise and return only the label.",
      "Clarify allowed categories.",
      "Ask for exactly one word.",
      "Avoid punctuation in the answer.",
    ]);
  });
});
