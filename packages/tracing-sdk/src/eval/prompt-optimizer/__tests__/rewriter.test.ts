import { describe, expect, it, vi } from "vitest";
import { Rewriter } from "../rewriter";
import { Prompt } from "../prompt";
import type { OptimizerModel } from "../types";

function fakeOptimizerModel(response: string): OptimizerModel {
  return { generate: vi.fn(async () => response) };
}

describe("Rewriter.rewrite", () => {
  it("sends the prompt text and instruction to the optimizer model and returns a cloned prompt with the cleaned response", async () => {
    const optimizerModel = fakeOptimizerModel("Rewritten prompt text.");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

    const result = await rewriter.rewrite(prompt, "Be more concise.");

    expect(optimizerModel.generate).toHaveBeenCalledWith(
      [
        "Rewrite the prompt below to improve evaluation score.",
        "Preserve all template variables exactly, including {{input}}.",
        "Return only the rewritten prompt text. Do not wrap it in markdown.",
        "",
        "Mutation instruction: Be more concise.",
        "",
        "Prompt:",
        "Classify: {{input}}",
      ].join("\n"),
    );
    expect(result.toText()).toBe("Rewritten prompt text.");
    expect(result).not.toBe(prompt);
  });

  it("falls back to a deterministic default instruction (seed=1) when none is provided", async () => {
    const optimizerModel = fakeOptimizerModel("ok");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    await rewriter.rewrite(prompt);

    expect(optimizerModel.generate).toHaveBeenCalledWith(
      expect.stringContaining(
        "Mutation instruction: Make the prompt more explicit and robust.",
      ),
    );
  });

  it("strips markdown code fences from the model response", async () => {
    const optimizerModel = fakeOptimizerModel(
      "```text\nCleaned instructions here.\n```",
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const result = await rewriter.rewrite(prompt);

    expect(result.toText()).toBe("Cleaned instructions here.");
  });

  it("truncates the response to mutationConfig.maxChars", async () => {
    const optimizerModel = fakeOptimizerModel("0123456789");
    const rewriter = new Rewriter(optimizerModel, { maxChars: 5 });
    const prompt = new Prompt({ textTemplate: "base" });

    const result = await rewriter.rewrite(prompt);

    expect(result.toText()).toBe("01234");
  });

  it("preserves the prompt shape via cloneWithText for a messages-based prompt", async () => {
    const optimizerModel = fakeOptimizerModel("New system instructions.");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({
      messagesTemplate: [{ role: "user", content: "{{input}}" }],
    });

    const result = await rewriter.rewrite(prompt);

    expect(result.messagesTemplate).toEqual([
      { role: "system", content: "New system instructions." },
    ]);
  });
});

describe("Rewriter.propose", () => {
  it("splits the response into one instruction per line and strips bullet/number prefixes", async () => {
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

  it("includes the task and current prompt text in the request to the optimizer model", async () => {
    const optimizerModel = fakeOptimizerModel("- one instruction");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base prompt text" });

    await rewriter.propose(3, "Classify feelings", prompt);

    expect(optimizerModel.generate).toHaveBeenCalledWith(
      [
        "Propose 3 distinct prompt instructions for this task.",
        "Return one instruction per line. No numbering is required.",
        "",
        "Task: Classify feelings",
        "",
        "Current prompt:",
        "base prompt text",
      ].join("\n"),
    );
  });

  it("truncates to the requested count when the model returns more lines than asked", async () => {
    const optimizerModel = fakeOptimizerModel(
      ["one", "two", "three", "four"].join("\n"),
    );
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const proposals = await rewriter.propose(2, "task", prompt);

    expect(proposals).toEqual(["one", "two"]);
  });

  it("filters out blank lines", async () => {
    const optimizerModel = fakeOptimizerModel("one\n\n\ntwo\n");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const proposals = await rewriter.propose(5, "task", prompt);

    expect(proposals).toEqual(["one", "two"]);
  });

  it("falls back to the raw trimmed response as a single proposal when nothing survives filtering", async () => {
    const optimizerModel = fakeOptimizerModel("   \n   \n");
    const rewriter = new Rewriter(optimizerModel);
    const prompt = new Prompt({ textTemplate: "base" });

    const proposals = await rewriter.propose(3, "task", prompt);

    expect(proposals).toEqual([""]);
  });
});
