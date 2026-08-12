import { describe, expect, it } from "vitest";
import {
  canonicalizeSpan,
  resolveOriginFromAttributes,
} from "../canonical";

describe("canonicalizeSpan", () => {
  it("maps OpenInference LLM spans", () => {
    const result = canonicalizeSpan({
      name: "ChatOpenAI",
      attributes: {
        "openinference.span.kind": "LLM",
        "llm.token_count.prompt": 10,
        "llm.token_count.completion": 5,
        "llm.token_count.total": 15,
        "input.value": "hi",
        "output.value": "hello",
      },
    });
    expect(result.stepType).toBe("llm_call");
    expect(result.tokenUsage?.totalTokens).toBe(15);
    expect(result.input).toBe("hi");
  });

  it("maps gen_ai chat operations", () => {
    const result = canonicalizeSpan({
      name: "chat gpt-4o",
      attributes: {
        "gen_ai.operation.name": "chat",
        "gen_ai.request.model": "gpt-4o",
        "gen_ai.usage.prompt_tokens": 3,
        "gen_ai.usage.completion_tokens": 2,
      },
    });
    expect(result.stepType).toBe("llm_call");
    expect(result.modelName).toBe("gpt-4o");
    expect(result.tokenUsage?.totalTokens).toBe(5);
  });

  it("maps OpenLLMetry tool spans", () => {
    const result = canonicalizeSpan({
      name: "tool.search",
      attributes: {
        "traceloop.span.kind": "tool",
      },
    });
    expect(result.stepType).toBe("tool_call");
  });
});

describe("resolveOriginFromAttributes", () => {
  it("defaults to application", () => {
    expect(
      resolveOriginFromAttributes({
        resourceAttributes: {},
        rootAttributes: {},
      }),
    ).toBe("application");
  });

  it("reads evals.origin (and qwery.origin alias)", () => {
    expect(
      resolveOriginFromAttributes({
        resourceAttributes: {},
        rootAttributes: { "evals.origin": "evaluation" },
      }),
    ).toBe("evaluation");
    expect(
      resolveOriginFromAttributes({
        resourceAttributes: {},
        rootAttributes: { "qwery.origin": "simulation" },
      }),
    ).toBe("simulation");
  });
});
