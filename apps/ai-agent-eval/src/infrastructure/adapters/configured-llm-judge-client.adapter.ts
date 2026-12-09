import { createSign } from "node:crypto";
import type {
  LLMJudgeClient,
  JudgeResponse,
} from "../../domain/ports/llm-judge.port";
import type {
  LLMJudgeCredentials,
  LLMJudgeIntegrationConfig,
  LLMJudgeProvider,
} from "../../domain/llm-judge-integration";
import type { MetricDetailValue } from "../../domain/evaluation";

type JudgeInput = Parameters<LLMJudgeClient["judge"]>[0];

type RemoteJudgeResponse = {
  model?: string;
  overall_confidence?: number;
  metrics?: Array<{
    metric_name: string;
    score: number;
    label?: string | null;
    reason?: string | null;
    details?: Record<string, MetricDetailValue>;
  }>;
};

type RemoteJudgeMetric = NonNullable<RemoteJudgeResponse["metrics"]>[number];

type ChatCompletionChoice = {
  finish_reason?: string | null;
  text?: string | null;
  message?: {
    content?: string | Array<{ text?: string }> | null;
    reasoning_content?: string | null;
    reasoning?: string | null;
    thinking?: string | null;
  };
};

export type ConfiguredJudge = {
  provider: LLMJudgeProvider;
  config: LLMJudgeIntegrationConfig;
  credentials: LLMJudgeCredentials;
};

function stripMarkdownJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1]!.trim() : trimmed;
}

function extractJsonObject(text: string): string {
  const stripped = stripMarkdownJson(text);
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1) return stripped;
  return stripped.slice(start, end >= start ? end + 1 : undefined);
}

function repairTruncatedJson(text: string): string {
  const source = extractJsonObject(text);
  let output = "";
  let inString = false;
  let escaped = false;
  const stack: string[] = [];

  for (const char of source) {
    output += char;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      stack.push("}");
    } else if (char === "[") {
      stack.push("]");
    } else if (
      (char === "}" || char === "]") &&
      stack[stack.length - 1] === char
    ) {
      stack.pop();
    }
  }

  if (escaped) output = output.slice(0, -1);
  if (inString) output += '"';
  return output.replace(/,\s*$/u, "") + stack.reverse().join("");
}

function parseRemoteJudgeResponse(text: string): RemoteJudgeResponse {
  const candidates = [
    stripMarkdownJson(text),
    extractJsonObject(text),
    repairTruncatedJson(text),
  ];
  let lastError: unknown;
  for (const candidate of new Set(candidates)) {
    try {
      return JSON.parse(candidate) as RemoteJudgeResponse;
    } catch (error) {
      lastError = error;
    }
  }
  const message =
    lastError instanceof Error ? lastError.message : "Invalid JSON";
  throw new Error(`Judge returned malformed JSON: ${message}`);
}

function metricFromShorthand(
  metricName: string,
  value: unknown,
): RemoteJudgeMetric | null {
  if (typeof value === "number") {
    return {
      metric_name: metricName,
      score: value,
      label: value >= 0.5 ? "pass" : "fail",
      reason: null,
      details: {},
    };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  if (typeof candidate["score"] !== "number") {
    return null;
  }
  return {
    metric_name: metricName,
    score: candidate["score"],
    label:
      typeof candidate["label"] === "string" ? candidate["label"] : undefined,
    reason:
      typeof candidate["reason"] === "string" ? candidate["reason"] : null,
    details:
      candidate["details"] &&
      typeof candidate["details"] === "object" &&
      !Array.isArray(candidate["details"])
        ? (candidate["details"] as Record<string, MetricDetailValue>)
        : {},
  };
}

function normalizeRemoteJudgeResponse(
  parsed: RemoteJudgeResponse,
): RemoteJudgeResponse {
  if (Array.isArray(parsed.metrics)) return parsed;

  const shorthandMetrics = Object.entries(
    parsed as Record<string, unknown>,
  ).flatMap(([key, value]) => {
    if (key === "model" || key === "overall_confidence" || key === "metrics") {
      return [];
    }
    const metric = metricFromShorthand(key, value);
    return metric ? [metric] : [];
  });

  return shorthandMetrics.length > 0
    ? { ...parsed, metrics: shorthandMetrics }
    : parsed;
}

function parseJudgeResponse(text: string, model: string): JudgeResponse {
  const parsed = normalizeRemoteJudgeResponse(parseRemoteJudgeResponse(text));
  if (!Array.isArray(parsed.metrics)) {
    throw new Error("Judge response did not contain a metrics array.");
  }
  return {
    // Prefer the model the provider itself reports running (useful behind
    // routing layers like Ollama) over the one we requested.
    model: parsed.model ?? model,
    overallConfidence:
      typeof parsed.overall_confidence === "number"
        ? parsed.overall_confidence
        : null,
    metrics: parsed.metrics.map((metric) => ({
      metricName: metric.metric_name,
      score: Math.max(0, Math.min(1, Number(metric.score))),
      label: metric.label ?? null,
      reason: metric.reason ?? null,
      details: metric.details ?? {},
    })),
  };
}

function chatCompletionText(response: Record<string, unknown>): {
  text: string;
  finishReason: string | null;
  source: string;
} {
  const choice = (response.choices as ChatCompletionChoice[] | undefined)?.[0];
  const content = choice?.message?.content;
  const contentText =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text ?? "").join("")
        : "";
  const candidates = [
    ["message.content", contentText],
    ["message.reasoning_content", choice?.message?.reasoning_content],
    ["message.reasoning", choice?.message?.reasoning],
    ["message.thinking", choice?.message?.thinking],
    ["choice.text", choice?.text],
  ] as const;
  const selected = candidates.find(
    ([, value]) => typeof value === "string" && value.trim().length > 0,
  );
  return {
    text: selected?.[1] ?? "",
    finishReason:
      typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
    source: selected?.[0] ?? "none",
  };
}

function invalidJsonDetail(completion: {
  text: string;
  finishReason: string | null;
  source: string;
}): string {
  const truncation =
    completion.finishReason === "length"
      ? " Provider stopped because the output-token limit was reached."
      : "";
  return `finish_reason=${completion.finishReason ?? "unknown"}, response_source=${completion.source}, response_chars=${completion.text.length}.${truncation}`;
}

async function requestJson(
  url: string,
  init: RequestInit,
  options: { attempts?: number; timeoutMs?: number } = {},
): Promise<Record<string, unknown>> {
  const attempts = options.attempts ?? 3;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? 60_000,
    );
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const text = await response.text();
      if (!response.ok) {
        if (
          (response.status === 429 || response.status >= 500) &&
          attempt + 1 < attempts
        ) {
          await new Promise((resolve) =>
            setTimeout(resolve, 500 * 2 ** attempt),
          );
          continue;
        }
        throw new Error(
          `Judge provider request failed (${response.status}): ${text.slice(0, 500)}`,
        );
      }
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch (error) {
      if (attempt + 1 < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        continue;
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error("Judge provider request failed after retries.");
}

function messages(input: JudgeInput) {
  return [
    { role: "system", content: input.prompt.system },
    { role: "user", content: input.prompt.user },
  ];
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/g, "");
}

async function vertexAccessToken(
  config: LLMJudgeIntegrationConfig,
  credentials: LLMJudgeCredentials,
): Promise<string> {
  if (config.authMode === "service_account" && credentials.serviceAccountJson) {
    const account = JSON.parse(credentials.serviceAccountJson) as {
      client_email: string;
      private_key: string;
      token_uri?: string;
    };
    const now = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = base64Url(
      JSON.stringify({
        iss: account.client_email,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        aud: account.token_uri ?? "https://oauth2.googleapis.com/token",
        iat: now,
        exp: now + 3600,
      }),
    );
    const signer = createSign("RSA-SHA256");
    signer.update(`${header}.${claims}`);
    const assertion = `${header}.${claims}.${base64Url(signer.sign(account.private_key))}`;
    const tokenResponse = await requestJson(
      account.token_uri ?? "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }),
      },
    );
    if (typeof tokenResponse.access_token !== "string") {
      throw new Error("Vertex service account token exchange failed.");
    }
    return tokenResponse.access_token;
  }

  const configured = process.env["GOOGLE_ACCESS_TOKEN"];
  if (configured) return configured;
  const response = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" } },
  );
  if (!response.ok) {
    throw new Error(
      "Vertex ADC is unavailable. Configure GOOGLE_ACCESS_TOKEN or service-account JSON.",
    );
  }
  const json = (await response.json()) as { access_token?: string };
  if (!json.access_token)
    throw new Error("Vertex ADC did not return an access token.");
  return json.access_token;
}

class ConfiguredLLMJudgeClient implements LLMJudgeClient {
  constructor(private readonly integration: ConfiguredJudge) {}

  async judge(input: JudgeInput): Promise<JudgeResponse> {
    const { provider, config, credentials } = this.integration;
    const model = config.model;

    if (provider === "openai") {
      const response = await requestJson(
        `${(config.endpoint ?? "https://api.openai.com/v1").replace(/\/$/, "")}/responses`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${credentials.apiKey ?? ""}`,
            ...(config.organization
              ? { "OpenAI-Organization": config.organization }
              : {}),
            ...(config.openaiProject
              ? { "OpenAI-Project": config.openaiProject }
              : {}),
          },
          body: JSON.stringify({
            model,
            input: messages(input),
            temperature: 0,
            text: { format: { type: "json_object" } },
          }),
        },
      );
      const outputText =
        typeof response.output_text === "string"
          ? response.output_text
          : ((
              response.output as
                | Array<{ content?: Array<{ text?: string }> }>
                | undefined
            )?.[0]?.content?.[0]?.text ?? "");
      return parseJudgeResponse(outputText, model);
    }

    if (provider === "anthropic") {
      const response = await requestJson(
        `${(config.endpoint ?? "https://api.anthropic.com").replace(/\/$/, "")}/v1/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": credentials.apiKey ?? "",
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            temperature: 0,
            system: input.prompt.system,
            messages: [{ role: "user", content: input.prompt.user }],
          }),
        },
      );
      const text =
        (response.content as Array<{ text?: string }> | undefined)?.[0]?.text ??
        "";
      return parseJudgeResponse(text, model);
    }

    if (provider === "gemini" || provider === "vertex") {
      const vertex = provider === "vertex";
      const endpoint = vertex
        ? `https://${config.location ?? "us-central1"}-aiplatform.googleapis.com/v1/projects/${config.googleProject}/locations/${config.location ?? "us-central1"}/publishers/google/models/${model}:generateContent`
        : `${(config.endpoint ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "")}/models/${model}:generateContent`;
      const token = vertex
        ? await vertexAccessToken(config, credentials)
        : null;
      const response = await requestJson(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(vertex
            ? { Authorization: `Bearer ${token}` }
            : { "x-goog-api-key": credentials.apiKey ?? "" }),
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: input.prompt.system }] },
          contents: [{ role: "user", parts: [{ text: input.prompt.user }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
          },
        }),
      });
      const text =
        (
          response.candidates as
            | Array<{ content?: { parts?: Array<{ text?: string }> } }>
            | undefined
        )?.[0]?.content?.parts?.[0]?.text ?? "";
      return parseJudgeResponse(text, model);
    }

    const endpoint =
      provider === "azure_openai"
        ? `${(config.endpoint ?? "").replace(/\/$/, "")}/openai/deployments/${config.deployment ?? model}/chat/completions?api-version=${config.apiVersion ?? "2024-10-21"}`
        : `${(
            config.endpoint ??
            (provider === "ollama" ? "http://localhost:11434/v1" : "")
          ).replace(/\/$/, "")}/chat/completions`;
    const maxOutputTokens = Number(
      process.env["LLM_JUDGE_MAX_OUTPUT_TOKENS"] ?? "4096",
    );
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
        messages: messages(input),
        temperature: 0,
        max_tokens: maxOutputTokens,
        ...(provider === "ollama" ? { reasoning_effort: "low" } : {}),
        stream: false,
        response_format: { type: "json_object" },
      }),
    });
    console.log("OLLAMA RAW RESPONSE:", JSON.stringify(response, null, 2));
    console.log(
      "CHOICE:",
      JSON.stringify(
        (response.choices as Array<unknown> | undefined)?.[0],
        null,
        2,
      ),
    );
    const firstCompletion = chatCompletionText(response);
    const text = firstCompletion.text;
    try {
      return parseJudgeResponse(text, model);
    } catch (firstError) {
      const retryResponse = await requestJson(endpoint, {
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
          messages: [
            ...messages(input),
            ...(text ? [{ role: "assistant", content: text }] : []),
            {
              role: "user",
              content:
                "Repair and return the evaluation as one complete JSON object. Keep each reason under 30 words, include every requested metric exactly once, and output no markdown.",
            },
          ],
          temperature: 0,
          max_tokens: Math.max(maxOutputTokens, 8192),
          ...(provider === "ollama" ? { reasoning_effort: "low" } : {}),
          stream: false,
          response_format: { type: "json_object" },
        }),
      });
      const retryCompletion = chatCompletionText(retryResponse);
      const retryText = retryCompletion.text;
      try {
        return parseJudgeResponse(retryText, model);
      } catch (retryError) {
        const firstMessage =
          firstError instanceof Error ? firstError.message : String(firstError);
        const retryMessage =
          retryError instanceof Error ? retryError.message : String(retryError);
        throw new Error(
          `LLM judge returned invalid JSON twice. First response: ${firstMessage} (${invalidJsonDetail(firstCompletion)}). Retry: ${retryMessage} (${invalidJsonDetail(retryCompletion)}).`,
        );
      }
    }
  }
}

export function createConfiguredLLMJudgeClient(
  integration: ConfiguredJudge,
): LLMJudgeClient {
  return new ConfiguredLLMJudgeClient(integration);
}

export async function listConfiguredJudgeModels(
  integration: ConfiguredJudge,
): Promise<string[]> {
  const { provider, config, credentials } = integration;
  if (provider === "azure_openai" || provider === "vertex") {
    return config.model ? [config.model] : [];
  }
  const base =
    config.endpoint ??
    (provider === "openai"
      ? "https://api.openai.com/v1"
      : provider === "anthropic"
        ? "https://api.anthropic.com/v1"
        : provider === "gemini"
          ? "https://generativelanguage.googleapis.com/v1beta"
          : provider === "ollama"
            ? "http://localhost:11434/v1"
            : "");
  const url =
    provider === "gemini"
      ? `${base.replace(/\/$/, "")}/models`
      : `${base.replace(/\/$/, "")}/models`;
  const response = await requestJson(url, {
    headers: {
      ...(provider === "anthropic"
        ? {
            "x-api-key": credentials.apiKey ?? "",
            "anthropic-version": "2023-06-01",
          }
        : provider === "gemini"
          ? { "x-goog-api-key": credentials.apiKey ?? "" }
          : credentials.apiKey
            ? { Authorization: `Bearer ${credentials.apiKey}` }
            : {}),
    },
  });
  const rows = (response.data ?? response.models) as
    | Array<{ id?: string; name?: string }>
    | undefined;
  return (rows ?? [])
    .map((row) => row.id ?? row.name?.replace(/^models\//, "") ?? "")
    .filter(Boolean);
}
