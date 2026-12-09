import { describe, expect, it } from "vitest";
import { Prompt } from "../prompt";

describe("Prompt — textTemplate", () => {
  it("stores the text template and leaves messagesTemplate undefined", () => {
    const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

    expect(prompt.textTemplate).toBe("Classify: {{input}}");
    expect(prompt.messagesTemplate).toBeUndefined();
  });

  it("toText() returns the raw text template", () => {
    const prompt = new Prompt({ textTemplate: "Classify: {{input}}" });

    expect(prompt.toText()).toBe("Classify: {{input}}");
  });

  it("interpolate() substitutes a simple {{var}}", () => {
    const prompt = new Prompt({ textTemplate: "Text: {{input}}" });

    const rendered = prompt.interpolate({ input: "hello" });

    expect(rendered.toText()).toBe("Text: hello");
    expect(rendered).not.toBe(prompt);
  });

  it("interpolate() resolves dotted paths", () => {
    const prompt = new Prompt({ textTemplate: "Name: {{user.name}}" });

    const rendered = prompt.interpolate({ user: { name: "Ada" } });

    expect(rendered.toText()).toBe("Name: Ada");
  });

  it("interpolate() leaves the placeholder untouched when the value is undefined", () => {
    const prompt = new Prompt({ textTemplate: "Text: {{missing}}" });

    const rendered = prompt.interpolate({ input: "hello" });

    expect(rendered.toText()).toBe("Text: {{missing}}");
  });

  it("interpolate() leaves the placeholder untouched when the value is null", () => {
    const prompt = new Prompt({ textTemplate: "Text: {{value}}" });

    const rendered = prompt.interpolate({ value: null });

    expect(rendered.toText()).toBe("Text: {{value}}");
  });

  it("interpolate() leaves the placeholder untouched when an intermediate path segment isn't an object", () => {
    const prompt = new Prompt({ textTemplate: "Name: {{user.name}}" });

    const rendered = prompt.interpolate({ user: "not-an-object" });

    expect(rendered.toText()).toBe("Name: {{user.name}}");
  });

  it("interpolate() coerces non-string values to strings", () => {
    const prompt = new Prompt({ textTemplate: "Count: {{count}}" });

    const rendered = prompt.interpolate({ count: 3 });

    expect(rendered.toText()).toBe("Count: 3");
  });

  it("cloneWithText() replaces the text template entirely", () => {
    const prompt = new Prompt({ textTemplate: "old text" });

    const cloned = prompt.cloneWithText("new text");

    expect(cloned.toText()).toBe("new text");
    expect(cloned.textTemplate).toBe("new text");
    expect(cloned.messagesTemplate).toBeUndefined();
  });

  it("toJSON() round-trips the text template", () => {
    const prompt = new Prompt({ textTemplate: "hello {{input}}" });

    expect(prompt.toJSON()).toEqual({ textTemplate: "hello {{input}}" });
  });
});

describe("Prompt — messagesTemplate", () => {
  it("stores the messages template and leaves textTemplate undefined", () => {
    const prompt = new Prompt({
      messagesTemplate: [
        { role: "system", content: "You classify text." },
        { role: "user", content: "{{input}}" },
      ],
    });

    expect(prompt.textTemplate).toBeUndefined();
    expect(prompt.messagesTemplate).toEqual([
      { role: "system", content: "You classify text." },
      { role: "user", content: "{{input}}" },
    ]);
  });

  it("defensively clones the messages array so later mutation of the input doesn't leak in", () => {
    const messages = [{ role: "system", content: "original" }];
    const prompt = new Prompt({ messagesTemplate: messages });

    messages[0]!.content = "mutated";
    messages.push({ role: "user", content: "extra" });

    expect(prompt.messagesTemplate).toEqual([
      { role: "system", content: "original" },
    ]);
  });

  it("toText() joins role: content pairs with newlines", () => {
    const prompt = new Prompt({
      messagesTemplate: [
        { role: "system", content: "You classify text." },
        { role: "user", content: "Text: {{input}}" },
      ],
    });

    expect(prompt.toText()).toBe(
      "system: You classify text.\nuser: Text: {{input}}",
    );
  });

  it("interpolate() substitutes variables inside every message's content and preserves roles", () => {
    const prompt = new Prompt({
      messagesTemplate: [
        { role: "system", content: "You classify text." },
        { role: "user", content: "Text: {{input}}" },
      ],
    });

    const rendered = prompt.interpolate({ input: "I am happy" });

    expect(rendered.messagesTemplate).toEqual([
      { role: "system", content: "You classify text." },
      { role: "user", content: "Text: I am happy" },
    ]);
  });

  it("cloneWithText() prepends a system message and keeps the user turn", () => {
    const prompt = new Prompt({
      messagesTemplate: [{ role: "user", content: "{{input}}" }],
    });

    const cloned = prompt.cloneWithText("rewritten instructions");

    expect(cloned.messagesTemplate).toEqual([
      { role: "system", content: "rewritten instructions" },
      { role: "user", content: "{{input}}" },
    ]);
    expect(cloned.textTemplate).toBeUndefined();
  });

  it("cloneWithText() replaces only the system message when text has no role tags", () => {
    const prompt = new Prompt({
      messagesTemplate: [
        { role: "system", content: "old" },
        { role: "user", content: "Text: {{input}}" },
      ],
    });

    const cloned = prompt.cloneWithText("new instructions");

    expect(cloned.messagesTemplate).toEqual([
      { role: "system", content: "new instructions" },
      { role: "user", content: "Text: {{input}}" },
    ]);
  });

  it("cloneWithText() parses role-tagged text back into separate messages", () => {
    const prompt = new Prompt({
      messagesTemplate: [
        { role: "system", content: "old" },
        { role: "user", content: "Text: {{input}}" },
      ],
    });

    const cloned = prompt.cloneWithText(
      "system: You classify feelings\nuser: Given {{input}}, reply with one word.",
    );

    expect(cloned.messagesTemplate).toEqual([
      { role: "system", content: "You classify feelings" },
      { role: "user", content: "Given {{input}}, reply with one word." },
    ]);
  });

  it("cloneWithText() restores the user turn when the rewrite only returns a system message", () => {
    const prompt = new Prompt({
      messagesTemplate: [
        { role: "system", content: "old" },
        { role: "user", content: "Text: {{input}}" },
      ],
    });

    const cloned = prompt.cloneWithText("system: Only instructions");

    expect(cloned.messagesTemplate).toEqual([
      { role: "system", content: "Only instructions" },
      { role: "user", content: "Text: {{input}}" },
    ]);
  });

  it("toJSON() round-trips the messages template", () => {
    const prompt = new Prompt({
      messagesTemplate: [{ role: "user", content: "{{input}}" }],
    });

    expect(prompt.toJSON()).toEqual({
      messagesTemplate: [{ role: "user", content: "{{input}}" }],
    });
  });
});
