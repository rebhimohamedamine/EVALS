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

function providerResponse(content: string) {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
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
  });
});
