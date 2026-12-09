import { describe, expect, it, vi } from "vitest";
import { TraceSession } from "../../core/trace-session";
import { tracedTool } from "../traced-tool";
import { tracedLLM } from "../traced-llm";
import { tracedRetriever } from "../traced-retriever";
import type { TracingHttpClient } from "../../client/tracing-http-client";
import type { FlushWorker } from "../../core/flush-worker";
import type { AddStepPayload } from "../../types";

function makeSession() {
  const steps: AddStepPayload[] = [];
  const client = {
    addStep: vi.fn(async (_traceId: string, payload: AddStepPayload) => {
      steps.push(payload);
    }),
  } as unknown as TracingHttpClient;
  const worker = {
    enqueue: (operation: () => Promise<void>) => void operation(),
  } as unknown as FlushWorker;

  const session = new TraceSession({
    traceId: "trace-1",
    client,
    worker,
    failSilently: true,
  });

  return { session, steps };
}

describe("traced wrappers build a real execution tree", () => {
  it("parents a nested LLM call under the tool call that invoked it", async () => {
    const { session, steps } = makeSession();

    const llm = tracedLLM(async (input: string) => `answer:${input}`, session, {
      name: "gpt-4o",
    });
    const tool = tracedTool(
      async (query: string) => {
        return llm(query);
      },
      session,
      { name: "search_db" },
    );

    await tool("select 1");

    expect(steps).toHaveLength(2);
    const [llmStep, toolStep] = steps;
    expect(toolStep.name).toBe("search_db");
    expect(toolStep.parentId).toBeNull();
    expect(llmStep.name).toBe("gpt-4o");
    expect(llmStep.parentId).toBe(toolStep.id);
    expect(llmStep.id).not.toBe(toolStep.id);
  });

  it("parents a nested retrieval call under the tool call", async () => {
    const { session, steps } = makeSession();

    const retrieve = tracedRetriever(
      async (query: string) => [`doc:${query}`],
      session,
      { name: "vector_search" },
    );
    const tool = tracedTool(
      async (query: string) => retrieve(query),
      session,
      { name: "rag_lookup" },
    );

    await tool("docs");

    const [retrievalStep, toolStep] = steps;
    expect(retrievalStep.parentId).toBe(toolStep.id);
  });

  it("keeps sibling calls at the same level when not nested", async () => {
    const { session, steps } = makeSession();

    const llm = tracedLLM(async (input: string) => input, session, {
      name: "llm",
    });
    await llm("a");
    await llm("b");

    expect(steps).toHaveLength(2);
    expect(steps[0].parentId).toBeNull();
    expect(steps[1].parentId).toBeNull();
    expect(steps[0].id).not.toBe(steps[1].id);
  });

  it("still records the step with the correct parent when the wrapped call throws", async () => {
    const { session, steps } = makeSession();

    const failingLlm = tracedLLM(
      async () => {
        throw new Error("boom");
      },
      session,
      { name: "flaky-llm" },
    );
    const tool = tracedTool(
      async () => {
        await failingLlm("x");
      },
      session,
      { name: "outer_tool" },
    );

    await expect(tool()).rejects.toThrow("boom");

    const [llmStep, toolStep] = steps;
    expect(llmStep.error).toBe("boom");
    expect(llmStep.parentId).toBe(toolStep.id);
    expect(toolStep.error).toBe("boom");
    expect(toolStep.parentId).toBeNull();
  });
});
