import { afterEach, describe, expect, it, vi } from "vitest";
import { createConfiguredLLMJudgeClient } from "../configured-llm-judge-client.adapter";

const judgeInput = {
  rubric: {
    id: "trace_metrics_v1",
    version: "1.0.0",
    taskType: "trace_evaluation",
    metrics: [{ name: "agentic_planning_quality" }],
    buildPrompt: () => ({ system: "", user: "" }),
  },
  interaction: {
    id: "interaction-1" as never,
    task_type: "trace_evaluation",
    env: "dev" as const,
    app: "qwery-eval",
    agent_name: "inline-eval",
    agent_version: "inline",
    model_name: "unknown",
    model_version: null,
    payload: {},
    created_at: new Date(),
  },
  prompt: {
    system: "Return JSON.",
    user: "Evaluate the trace.",
  },
};

function providerResponse(content: string, finishReason = "stop") {
  return new Response(
    JSON.stringify({
      choices: [{ finish_reason: finishReason, message: { content } }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function providerReasoningResponse(reasoningContent: string) {
  return new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: "stop",
          message: { content: "", reasoning_content: reasoningContent },
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("ConfiguredLLMJudgeClient", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("repairs a response truncated after a valid metric score", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        providerResponse(
          '{"model":"ollama","overall_confidence":0.8,"metrics":[{"metric_name":"agentic_planning_quality","score":0.82',
        ),
      ),
    );

    const client = createConfiguredLLMJudgeClient({
      provider: "ollama",
      config: {
        endpoint: "https://ollama.com/v1",
        model: "judge-model",
      },
      credentials: { apiKey: "secret" },
    });

    const result = await client.judge(judgeInput);
    expect(result.model).toBe("ollama");
    expect(result.metrics[0]?.score).toBe(0.82);
  });

  it("retries once when the first response is not JSON", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(providerResponse("not json"))
      .mockResolvedValueOnce(
        providerResponse(
          JSON.stringify({
            model: "ollama",
            overall_confidence: 0.9,
            metrics: [
              {
                metric_name: "agentic_planning_quality",
                score: 0.91,
                label: "pass",
                reason: "The plan is coherent.",
                details: {},
              },
            ],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = createConfiguredLLMJudgeClient({
      provider: "ollama",
      config: {
        endpoint: "https://ollama.com/v1",
        model: "judge-model",
      },
      credentials: { apiKey: "secret" },
    });

    const result = await client.judge(judgeInput);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.metrics[0]?.score).toBe(0.91);

    const retryRequest = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const retryBody = JSON.parse(String(retryRequest.body)) as {
      max_tokens: number;
      reasoning_effort: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(retryBody.max_tokens).toBe(8192);
    expect(retryBody.reasoning_effort).toBe("low");
    expect(retryBody.messages.at(-2)).toEqual({
      role: "assistant",
      content: "not json",
    });
  });

  it("reports when both responses hit the output-token limit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        providerResponse('{"metrics":[{"metric_name":', "length"),
      ),
    );

    const client = createConfiguredLLMJudgeClient({
      provider: "ollama",
      config: {
        endpoint: "https://ollama.com/v1",
        model: "judge-model",
      },
      credentials: { apiKey: "secret" },
    });

    await expect(client.judge(judgeInput)).rejects.toThrow(
      "Provider stopped because the output-token limit was reached.",
    );
  });

  it("uses reasoning content when a thinking model leaves content empty", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        providerReasoningResponse(
          JSON.stringify({
            model: "gpt-oss:20b-cloud",
            overall_confidence: 0.8,
            metrics: [
              {
                metric_name: "agentic_planning_quality",
                score: 0.87,
              },
            ],
          }),
        ),
      ),
    );

    const client = createConfiguredLLMJudgeClient({
      provider: "ollama",
      config: {
        endpoint: "https://ollama.com/v1",
        model: "gpt-oss:20b-cloud",
      },
      credentials: { apiKey: "secret" },
    });

    const result = await client.judge(judgeInput);
    expect(result.metrics[0]?.score).toBe(0.87);
  });

  it("accepts a fenced shorthand metric score map", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        providerResponse(
          '```json\n{\n  "agentic_planning_quality": 0.42\n}\n```',
        ),
      ),
    );

    const client = createConfiguredLLMJudgeClient({
      provider: "ollama",
      config: {
        endpoint: "https://ollama.com/v1",
        model: "judge-model",
      },
      credentials: { apiKey: "secret" },
    });

    const result = await client.judge(judgeInput);
    expect(result.metrics).toEqual([
      {
        metricName: "agentic_planning_quality",
        score: 0.42,
        label: "fail",
        reason: null,
        details: {},
      },
    ]);
  });
});
