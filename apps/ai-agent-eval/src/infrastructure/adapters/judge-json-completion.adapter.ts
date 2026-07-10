import {
  isLLMJudgeClientConfigured,
} from "./llm-judge-client.adapter";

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

async function readAssistantContent(response: Response): Promise<string | null> {
  if (!response.ok) return null;
  const raw = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = raw.choices?.[0]?.message?.content;
  return typeof content === "string" && content.trim().length > 0 ? content : null;
}

async function azureChatCompletion(params: ChatCompletionParams): Promise<string | null> {
  const azureApiKey = process.env["AZURE_API_KEY"];
  const azureResource = process.env["AZURE_RESOURCE_NAME"];
  const azureDeployment = process.env["AZURE_OPENAI_DEPLOYMENT"];
  const azureApiVersion = process.env["AZURE_API_VERSION"] ?? "2024-02-15-preview";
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
  return readAssistantContent(response);
}

async function openAiCompatibleChatCompletion(
  params: ChatCompletionParams,
  baseUrl: string,
  model: string,
  apiKey: string | undefined,
): Promise<string | null> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.user },
      ],
      max_tokens: 4096,
      temperature: 0,
      response_format: { type: "json_object" },
    }),
  });
  return readAssistantContent(response);
}

export async function completeJudgeJsonPrompt(
  params: ChatCompletionParams,
): Promise<string | null> {
  if (!isLLMJudgeClientConfigured()) return null;

  try {
    const azureResult = await azureChatCompletion(params);
    if (azureResult) return azureResult;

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

    return openAiCompatibleChatCompletion(params, ollamaBaseUrl, model, ollamaApiKey);
  } catch {
    return null;
  }
}
