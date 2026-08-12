import { describe, expect, it, vi } from "vitest";
import { EvalsCallbackHandler } from "../callback-handler";
import type { TraceSession } from "../../core/trace-session";

function mockSession() {
  return {
    addLlmStep: vi.fn(),
    addToolStep: vi.fn(),
    id: "trace-1",
  } as unknown as TraceSession & {
    addLlmStep: ReturnType<typeof vi.fn>;
    addToolStep: ReturnType<typeof vi.fn>;
  };
}

describe("EvalsCallbackHandler", () => {
  it("records chat model start/end as llm_call", async () => {
    const session = mockSession();
    const handler = new EvalsCallbackHandler({ session });

    await handler.handleChatModelStart(
      {},
      [[{ role: "user", content: "hi" }]],
      "run-1",
      undefined,
      undefined,
      undefined,
      { ls_model_name: "gpt-4o-mini" },
      "ChatOpenAI",
    );
    await handler.handleLLMEnd(
      {
        generations: [[{ text: "hello" }]],
        llmOutput: {
          tokenUsage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 },
        },
      },
      "run-1",
    );

    expect(session.addLlmStep).toHaveBeenCalledOnce();
    const step = session.addLlmStep.mock.calls[0][0];
    expect(step.name).toBe("ChatOpenAI");
    expect(step.tokenUsage).toEqual({
      promptTokens: 2,
      completionTokens: 1,
      totalTokens: 3,
    });
  });

  it("records tool start/end", async () => {
    const session = mockSession();
    const handler = new EvalsCallbackHandler({ session });
    await handler.handleToolStart(
      { name: "search" },
      JSON.stringify({ q: "x" }),
      "tool-1",
    );
    await handler.handleToolEnd({ hits: 1 }, "tool-1");

    expect(session.addToolStep).toHaveBeenCalledOnce();
    const step = session.addToolStep.mock.calls[0][0];
    expect(step.name).toBe("search");
    expect(step.input).toEqual({ q: "x" });
    expect(step.output).toEqual({ hits: 1 });
  });

  it("records llm errors", async () => {
    const session = mockSession();
    const handler = new EvalsCallbackHandler({ session });
    await handler.handleLLMStart({}, ["prompt"], "run-err");
    await handler.handleLLMError(new Error("fail"), "run-err");
    expect(session.addLlmStep.mock.calls[0][0].error).toBe("fail");
  });
});
