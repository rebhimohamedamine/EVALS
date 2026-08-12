import { getLogger } from "../../lib/logger";
import { isLLMJudgeClientConfigured } from "./llm-judge-client.adapter";

type ChatCompletionParams = {
  system: string;
  user: string;
};

function parseProviderModel(raw: string | undefined): {
  provider: string | null;
  model: string | null;
} {
  if (!raw?.trim()) return { provider: null, model: null };
  const slash = raw.indexOf("/");
  if (slash <= 0) return { provider: null, model: raw.trim() };
  return {
    provider: raw.slice(0, slash),
    model: raw.slice(slash + 1),
  };
}

/** Pull JSON object text from raw model output (fences, preamble, trailing junk). */
export function extractJsonObjectText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  if (candidate.startsWith("{") && candidate.endsWith("}")) return candidate;

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start >= 0 && end > start) return candidate.slice(start, end + 1);
  return null;
}

function assistantContentFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as {
    choices?: Array<{
      message?: {
        content?: unknown;
        reasoning?: unknown;
        reasoning_content?: unknown;
      };
    }>;
  };
  const message = root.choices?.[0]?.message;
  if (!message) return null;

  const fromContent = normalizeContent(message.content);
  if (fromContent) return fromContent;

  const fromReasoning = normalizeContent(
    message.reasoning_content ?? message.reasoning,
  );
  return fromReasoning;
}

function normalizeContent(content: unknown): string | null {
  if (typeof content === "string" && content.trim()) return content.trim();
  if (Array.isArray(content)) {
    const text = content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .join("")
      .trim();
    return text || null;
  }
  return null;
}

async function azureChatCompletion(
  params: ChatCompletionParams,
): Promise<string | null> {
  const azureApiKey = process.env["AZURE_API_KEY"];
  const azureResource = process.env["AZURE_RESOURCE_NAME"];
  const azureDeployment = process.env["AZURE_OPENAI_DEPLOYMENT"];
  const azureApiVersion =
    process.env["AZURE_API_VERSION"] ?? "2024-02-15-preview";
  if (!azureApiKey || !azureResource || !azureDeployment) return null;

  const url = `https://${azureResource}.openai.azure.com/openai/deployments/${azureDeployment}/chat/completions?api-version=${azureApiVersion}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": azureApiKey,
    },
    body: JSON.stringify({
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.user },
      ],
      max_completion_tokens: 4096,
      response_format: { type: "json_object" },
    }),
  });
  if (!response.ok) {
    const logger = await getLogger();
    logger.warn(
      { status: response.status, body: (await response.text()).slice(0, 500) },
      "[retune-llm] Azure chat completion failed",
    );
    return null;
  }
  return assistantContentFromPayload(await response.json());
}

async function openAiCompatibleChatCompletion(
  params: ChatCompletionParams,
  baseUrl: string,
  model: string,
  apiKey: string | undefined,
  options?: { jsonObjectFormat?: boolean },
): Promise<{ content: string | null; status: number; errorBody?: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: params.system },
      { role: "user", content: params.user },
    ],
    max_tokens: 8192,
    temperature: 0,
  };
  if (options?.jsonObjectFormat !== false) {
    body["response_format"] = { type: "json_object" };
  }

  const response = await fetch(
    `${baseUrl.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
  );

  if (!response.ok) {
    return {
      content: null,
      status: response.status,
      errorBody: (await response.text()).slice(0, 800),
    };
  }

  return {
    content: assistantContentFromPayload(await response.json()),
    status: response.status,
  };
}

export async function completeJudgeJsonPrompt(
  params: ChatCompletionParams,
): Promise<string | null> {
  if (!isLLMJudgeClientConfigured()) return null;

  const logger = await getLogger();

  try {
    const azureResult = await azureChatCompletion(params);
    if (azureResult) {
      return extractJsonObjectText(azureResult) ?? azureResult;
    }

    const judgeModel =
      process.env["EVAL_LLM_JUDGE_MODEL"] ??
      process.env["JUDGE_MODEL"] ??
      process.env["OLLAMA_CLOUD_MODEL"] ??
      process.env["DEFAULT_MODEL"] ??
      process.env["EVAL_MODEL"];
    const parsedJudgeModel = parseProviderModel(judgeModel);
    const provider =
      parsedJudgeModel.provider ??
      process.env["EVAL_LLM_JUDGE_PROVIDER"] ??
      process.env["JUDGE_PROVIDER"] ??
      process.env["AGENT_PROVIDER"] ??
      (process.env["OLLAMA_CLOUD_API_KEY"] ? "ollama-cloud" : null);
    const model = parsedJudgeModel.model ?? judgeModel;
    if (!model || (provider !== "ollama" && provider !== "ollama-cloud")) {
      logger.warn(
        { provider, model },
        "[retune-llm] No ollama/ollama-cloud judge configured for JSON completion",
      );
      return null;
    }

    const ollamaApiKey =
      process.env["EVAL_LLM_JUDGE_API_KEY"] ??
      process.env["JUDGE_API_KEY"] ??
      process.env["OLLAMA_CLOUD_API_KEY"] ??
      process.env["OLLAMA_API_KEY"];
    const ollamaBaseUrl =
      process.env["EVAL_LLM_JUDGE_BASE_URL"] ??
      process.env["JUDGE_BASE_URL"] ??
      (provider === "ollama-cloud"
        ? process.env["OLLAMA_CLOUD_BASE_URL"]
        : process.env["OLLAMA_BASE_URL"]) ??
      (provider === "ollama-cloud"
        ? "https://ollama.com/v1"
        : "http://localhost:11434/v1");

    let result = await openAiCompatibleChatCompletion(
      params,
      ollamaBaseUrl,
      model,
      ollamaApiKey,
      { jsonObjectFormat: true },
    );

    // Some cloud models (incl. kimi) reject response_format=json_object.
    if (!result.content && result.status >= 400) {
      logger.warn(
        {
          status: result.status,
          body: result.errorBody,
          model,
          baseUrl: ollamaBaseUrl,
        },
        "[retune-llm] JSON response_format failed; retrying without it",
      );
      result = await openAiCompatibleChatCompletion(
        params,
        ollamaBaseUrl,
        model,
        ollamaApiKey,
        { jsonObjectFormat: false },
      );
    }

    if (!result.content) {
      logger.warn(
        {
          status: result.status,
          body: result.errorBody,
          model,
          baseUrl: ollamaBaseUrl,
        },
        "[retune-llm] Empty chat completion for retune",
      );
      return null;
    }

    return extractJsonObjectText(result.content) ?? result.content;
  } catch (error) {
    logger.warn({ err: error }, "[retune-llm] completeJudgeJsonPrompt threw");
    return null;
  }
}
