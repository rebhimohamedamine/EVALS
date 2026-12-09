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

  it("carries LangChain's own run/parent-run ids as id/parentId", async () => {
    const session = mockSession();
    const handler = new EvalsCallbackHandler({ session });

    await handler.handleToolStart(
      { name: "sql_executor" },
      JSON.stringify({ q: "select 1" }),
      "tool-run-1",
      "chain-run-0",
    );
    await handler.handleToolEnd({ rows: [] }, "tool-run-1");

    await handler.handleChatModelStart(
      {},
      [[{ role: "user", content: "hi" }]],
      "llm-run-2",
      "tool-run-1",
    );
    await handler.handleLLMEnd({ generations: [[{ text: "ok" }]] }, "llm-run-2");

    const toolStep = session.addToolStep.mock.calls[0][0];
    const llmStep = session.addLlmStep.mock.calls[0][0];

    expect(toolStep.id).toBe("tool-run-1");
    expect(toolStep.parentId).toBe("chain-run-0");
    expect(llmStep.id).toBe("llm-run-2");
    expect(llmStep.parentId).toBe("tool-run-1");
  });
});
