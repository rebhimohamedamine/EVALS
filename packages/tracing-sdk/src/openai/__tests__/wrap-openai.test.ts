import { describe, expect, it, vi } from "vitest";
import { wrapOpenAI } from "../wrap-openai";
import type { TraceSession } from "../../core/trace-session";

function mockSession() {
  return {
    addLlmStep: vi.fn(),
    addToolStep: vi.fn(),
    addStep: vi.fn(),
    complete: vi.fn(),
    fail: vi.fn(),
    id: "trace-1",
  } as unknown as TraceSession & {
    addLlmStep: ReturnType<typeof vi.fn>;
  };
}

describe("wrapOpenAI", () => {
  it("records chat.completions.create success with token usage", async () => {
    const session = mockSession();
    const create = vi.fn(async (_params: Record<string, unknown>) => ({
      choices: [{ message: { content: "hi" } }],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    }));
    const client = wrapOpenAI(
      {
        chat: { completions: { create } },
      },
      { session },
    );

    const result = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(result.choices[0].message.content).toBe("hi");
    expect(session.addLlmStep).toHaveBeenCalledOnce();
    const step = session.addLlmStep.mock.calls[0][0];
    expect(step.name).toBe("gpt-4o-mini");
    expect(step.output).toBe("hi");
    expect(step.tokenUsage).toEqual({
      promptTokens: 3,
      completionTokens: 1,
      totalTokens: 4,
    });
    expect(step.metadata.provider).toBe("openai");
  });

  it("records errors on failed create", async () => {
    const session = mockSession();
    const create = vi.fn(async (_params: Record<string, unknown>) => {
      throw new Error("boom");
    });
    const client = wrapOpenAI(
      { chat: { completions: { create } } },
      { session },
    );

    await expect(
      client.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [],
      }),
    ).rejects.toThrow("boom");

    expect(session.addLlmStep).toHaveBeenCalledOnce();
    expect(session.addLlmStep.mock.calls[0][0].error).toBe("boom");
  });

  it("records streamed completions when the iterator finishes", async () => {
    const session = mockSession();
    async function* gen() {
      yield {
        choices: [{ delta: { content: "hel" } }],
      };
      yield {
        choices: [{ delta: { content: "lo" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      };
    }
    const create = vi.fn(async (_params: Record<string, unknown>) => gen());
    const client = wrapOpenAI(
      { chat: { completions: { create } } },
      { session },
    );

    const stream = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [],
      stream: true,
    });
    const parts: string[] = [];
    for await (const chunk of stream as AsyncIterable<{
      choices: Array<{ delta?: { content?: string } }>;
    }>) {
      parts.push(chunk.choices[0]?.delta?.content ?? "");
    }

    expect(parts.join("")).toBe("hello");
    expect(session.addLlmStep).toHaveBeenCalledOnce();
    expect(session.addLlmStep.mock.calls[0][0].tokenUsage?.totalTokens).toBe(2);
  });
});
