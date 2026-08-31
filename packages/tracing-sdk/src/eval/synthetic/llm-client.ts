import type { SyntheticLlmConfig } from "./types";

const DEFAULT_MODEL = "gpt-4.1-mini";
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
let warnedMissingApiKey = false;

function stripCodeFences(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed
    .replace(/^```[a-zA-Z0-9_-]*\s*/u, "")
    .replace(/```$/u, "")
    .trim();
}

function extractJsonBlock(value: string): string {
  const cleaned = stripCodeFences(value);
  const firstBrace = cleaned.indexOf("{");
  const firstBracket = cleaned.indexOf("[");
  const startCandidates = [firstBrace, firstBracket].filter(
    (index) => index >= 0,
  );
  const start = startCandidates.length > 0 ? Math.min(...startCandidates) : -1;
  if (start < 0) return cleaned;
  return cleaned.slice(start).trim();
}

export function resolveSyntheticLlmConfig(
  overrides?: Partial<SyntheticLlmConfig>,
): SyntheticLlmConfig {
  const model =
    overrides?.model ??
    process.env["SYNTH_LLM_MODEL"] ??
    process.env["OLLAMA_MODEL"] ??
    process.env["OPENAI_MODEL"] ??
    DEFAULT_MODEL;
  const baseUrl =
    overrides?.baseUrl ??
    process.env["SYNTH_LLM_BASE_URL"] ??
    process.env["OLLAMA_BASE_URL"] ??
    process.env["OPENAI_BASE_URL"] ??
    DEFAULT_BASE_URL;
  const apiKey =
    overrides?.apiKey ??
    process.env["SYNTH_LLM_API_KEY"] ??
    process.env["OLLAMA_API_KEY"] ??
    process.env["OPENAI_API_KEY"];
  const temperature =
    overrides?.temperature ??
    Number(process.env["SYNTH_LLM_TEMPERATURE"] ?? "0.2");
  const maxRetries =
    overrides?.maxRetries ??
    Number.parseInt(process.env["SYNTH_LLM_MAX_RETRIES"] ?? "2", 10);

  return {
    model,
    baseUrl: baseUrl.replace(/\/+$/u, ""),
    ...(apiKey ? { apiKey } : {}),
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(Number.isFinite(maxRetries) && maxRetries >= 0 ? { maxRetries } : {}),
  };
}

type OpenAiChatResponse = {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
};

async function chatCompletion(params: {
  config: SyntheticLlmConfig;
  systemPrompt: string;
  userPrompt: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { config, systemPrompt, userPrompt, signal } = params;
  const url = `${config.baseUrl}/chat/completions`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      temperature: config.temperature ?? 0.2,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
    signal,
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `[synthetic-llm] chat completion failed with status=${response.status}. body=${text}`,
    );
  }

  const parsed = JSON.parse(text) as OpenAiChatResponse;
  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new Error("[synthetic-llm] Missing assistant message content.");
  }
  return content;
}

export async function requestJsonFromLlm<T>(params: {
  config: SyntheticLlmConfig;
  systemPrompt: string;
  userPrompt: string;
  fallback: () => T;
}): Promise<T> {
  const { config, systemPrompt, userPrompt, fallback } = params;
  const maxRetries = config.maxRetries ?? 2;

  if (!config.apiKey) {
    if (!warnedMissingApiKey) {
      warnedMissingApiKey = true;
      console.warn(
        "[synthetic-llm] No API key configured (SYNTH_LLM_API_KEY/OLLAMA_API_KEY/OPENAI_API_KEY). Falling back to deterministic generator.",
      );
    }
    return fallback();
  }

  let lastError: string | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const content = await chatCompletion({
        config,
        systemPrompt,
        userPrompt,
      });
      const jsonText = extractJsonBlock(content);
      return JSON.parse(jsonText) as T;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }

  console.warn(
    `[synthetic-llm] Failed after ${maxRetries + 1} attempts. Falling back. lastError=${lastError ?? "unknown"}`,
  );
  return fallback();
}
