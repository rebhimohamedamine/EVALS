import { describe, it, expect, vi, afterAll } from "vitest";
import { createLLMJudgeClient } from "../llm-judge-client.adapter";

describe("createLLMJudgeClient", () => {
  const envBackup = { ...process.env };

  it("returns HttpLLMJudgeClient when JUDGE_API_URL is set", () => {
    process.env = {
      ...envBackup,
      JUDGE_API_URL: "https://example.com/judge",
      JUDGE_API_KEY: "secret",
    };

    const client = createLLMJudgeClient();
    expect(typeof client.judge).toBe("function");
  });

  it("throws in production when no judge configured", () => {
    process.env = {
      ...envBackup,
      NODE_ENV: "production",
    };
    delete process.env.JUDGE_API_URL;
    delete process.env.AZURE_API_KEY;
    delete process.env.AZURE_RESOURCE_NAME;
    delete process.env.AZURE_OPENAI_DEPLOYMENT;
    delete process.env.EVAL_LLM_JUDGE_MODEL;
    delete process.env.JUDGE_MODEL;
    delete process.env.OLLAMA_CLOUD_MODEL;
    delete process.env.DEFAULT_MODEL;
    delete process.env.EVAL_MODEL;

    expect(() => createLLMJudgeClient()).toThrow(
      "[judge] No judge configured. Set JUDGE_API_URL, AZURE_* env vars, or EVAL_LLM_JUDGE_MODEL/JUDGE_MODEL with Ollama env vars.",
    );
  });

  afterAll(() => {
    process.env = envBackup;
    vi.restoreAllMocks();
  });
});
