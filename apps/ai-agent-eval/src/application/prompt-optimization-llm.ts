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
    throw new Error(
      `LLM request failed (${response.status}): ${text.slice(0, 400)}`,
    );
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`LLM returned non-JSON response: ${text.slice(0, 200)}`);
  }
}

export type PromptOptimizationChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export async function completePromptOptimizationChat(
  target: PromptOptimizationLlmTarget,
  messages: PromptOptimizationChatMessage[],
): Promise<string> {
  const { provider, config, credentials } = target;
  const model = config.model;
  const safeMessages =
    messages.length > 0 ? messages : [{ role: "user" as const, content: "" }];

  if (provider === "anthropic") {
    const system = safeMessages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    const chatMessages = safeMessages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "assistant" : "user",
        content: message.content,
      }));
    const response = await requestJson(
      "https://api.anthropic.com/v1/messages",
      {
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
          ...(system ? { system } : {}),
          messages:
            chatMessages.length > 0
              ? chatMessages
              : [{ role: "user", content: system || "" }],
        }),
      },
    );
    return (
      (response.content as Array<{ text?: string }> | undefined)?.[0]?.text ??
      ""
    ).trim();
  }

  if (provider === "gemini" || provider === "vertex") {
    const endpoint =
      provider === "vertex"
        ? `https://${config.location ?? "us-central1"}-aiplatform.googleapis.com/v1/projects/${config.googleProject}/locations/${config.location ?? "us-central1"}/publishers/google/models/${model}:generateContent`
        : `${(config.endpoint ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "")}/models/${model}:generateContent`;
    const system = safeMessages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    const contents = safeMessages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      }));
    const response = await requestJson(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": credentials.apiKey ?? "",
      },
      body: JSON.stringify({
        contents:
          contents.length > 0
            ? contents
            : [{ role: "user", parts: [{ text: system || "" }] }],
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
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
      messages: safeMessages,
      temperature: 0.2,
      max_tokens: 1024,
      stream: false,
    }),
  });

  return chatCompletionText(response).trim();
}

export async function completePromptOptimizationText(
  target: PromptOptimizationLlmTarget,
  prompt: string,
): Promise<string> {
  return completePromptOptimizationChat(target, [
    { role: "user", content: prompt },
  ]);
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
    },
  );
  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `Agent run failed (${response.status}): ${text.slice(0, 400)}`,
    );
  }
  try {
    const parsed = JSON.parse(text) as {
      reply?: string;
      output?: string;
      message?: string;
    };
    return (parsed.reply ?? parsed.output ?? parsed.message ?? text).trim();
  } catch {
    return text.trim();
  }
}
