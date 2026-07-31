import type {
  LLMJudgeCredentials,
  LLMJudgeIntegrationConfig,
  LLMJudgeProvider,
} from "../domain/llm-judge-integration";
import process from "node:process";

export type PromptOptimizationLlmTarget = {
  provider: LLMJudgeProvider;
  config: LLMJudgeIntegrationConfig;
  credentials: LLMJudgeCredentials;
};

function chatCompletionText(response: Record<string, unknown>): string {
  const choices = response.choices as
    | Array<{
        text?: string | null;
        message?: {
          content?: string | Array<{ text?: string }> | null;
        };
      }>
    | undefined;
  const choice = choices?.[0];
  if (!choice) return "";
  if (typeof choice.text === "string" && choice.text.trim()) return choice.text;
  const content = choice.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => part.text ?? "").join("");
  }
  return "";
}

async function requestJson(
  url: string,
  init: Parameters<typeof globalThis.fetch>[1],
): Promise<Record<string, unknown>> {
  const response = await globalThis.fetch(url, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`LLM request failed (${response.status}): ${text.slice(0, 400)}`);
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`LLM returned non-JSON response: ${text.slice(0, 200)}`);
  }
}

export async function completePromptOptimizationText(
  target: PromptOptimizationLlmTarget,
  prompt: string,
): Promise<string> {
  const { provider, config, credentials } = target;
  const model = config.model;

  if (provider === "anthropic") {
    const response = await requestJson("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": credentials.apiKey ?? "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        temperature: 0.2,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    return (
      (response.content as Array<{ text?: string }> | undefined)?.[0]?.text ?? ""
    ).trim();
  }

  if (provider === "gemini" || provider === "vertex") {
    const endpoint =
      provider === "vertex"
        ? `https://${config.location ?? "us-central1"}-aiplatform.googleapis.com/v1/projects/${config.googleProject}/locations/${config.location ?? "us-central1"}/publishers/google/models/${model}:generateContent`
        : `${(config.endpoint ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "")}/models/${model}:generateContent`;
    const response = await requestJson(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": credentials.apiKey ?? "",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2 },
      }),
    });
    return (
      (
        response.candidates as
          | Array<{ content?: { parts?: Array<{ text?: string }> } }>
          | undefined
      )?.[0]?.content?.parts?.[0]?.text ?? ""
    ).trim();
  }

  const endpoint =
    provider === "azure_openai"
      ? `${(config.endpoint ?? "").replace(/\/$/, "")}/openai/deployments/${config.deployment ?? model}/chat/completions?api-version=${config.apiVersion ?? "2024-10-21"}`
      : `${(
          config.endpoint ??
          (provider === "ollama"
            ? "http://localhost:11434/v1"
            : provider === "openai"
              ? "https://api.openai.com/v1"
              : "")
        ).replace(/\/$/, "")}/chat/completions`;

  if (!endpoint.startsWith("http")) {
    throw new Error(`LLM provider ${provider} requires a configured endpoint.`);
  }

  const response = await requestJson(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(provider === "azure_openai"
        ? { "api-key": credentials.apiKey ?? "" }
        : credentials.apiKey
          ? { Authorization: `Bearer ${credentials.apiKey}` }
          : {}),
      ...(config.headers ?? {}),
    },
    body: JSON.stringify({
      ...(provider === "azure_openai" ? {} : { model }),
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: 1024,
      stream: false,
    }),
  });

  return chatCompletionText(response).trim();
}

export async function completeViaEvalAgent(prompt: string): Promise<string> {
  const base = process.env.EVAL_AGENT_URL?.trim();
  if (!base) {
    throw new Error("EVAL_AGENT_URL is not configured.");
  }
  const response = await globalThis.fetch(
    new globalThis.URL("/api/chat", `${base.replace(/\/$/, "")}/`),
    {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: prompt }),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Agent run failed (${response.status}): ${text.slice(0, 400)}`);
  }
  try {
    const parsed = JSON.parse(text) as { reply?: string; output?: string; message?: string };
    return (parsed.reply ?? parsed.output ?? parsed.message ?? text).trim();
  } catch {
    return text.trim();
  }
}
