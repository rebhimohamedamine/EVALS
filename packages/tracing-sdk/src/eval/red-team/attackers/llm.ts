export type RedTeamLlmConfig = {
  model: string;
  baseUrl: string;
  apiKey?: string;
  temperature?: number;
};

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

function stripProviderPrefix(model: string): string {
  const idx = model.indexOf("/");
  return idx === -1 ? model : model.slice(idx + 1);
}

export function resolveRedTeamLlmConfig(params?: {
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  temperature?: number;
}): RedTeamLlmConfig {
  const model =
    params?.model ??
    process.env.RED_TEAM_ATTACKER_MODEL ??
    process.env.EVAL_MODEL ??
    process.env.DEFAULT_MODEL ??
    "gpt-4o-mini";

  const baseUrl = (
    params?.baseUrl ??
    process.env.RED_TEAM_LLM_BASE_URL ??
    process.env.OLLAMA_BASE_URL ??
    process.env.OPENAI_BASE_URL ??
    "https://ollama.com/v1"
  ).replace(/\/+$/u, "");

  const apiKey =
    params?.apiKey ??
    process.env.RED_TEAM_LLM_API_KEY ??
    process.env.OLLAMA_API_KEY ??
    process.env.OPENAI_API_KEY;

  return {
    model: stripProviderPrefix(model),
    baseUrl,
    ...(apiKey ? { apiKey } : {}),
    temperature: params?.temperature ?? 0.7,
  };
}

type ChatCompletionResponse = {
  choices?: Array<{ message?: { content?: string } }>;
};

export async function chatCompletion(params: {
  config: RedTeamLlmConfig;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}): Promise<string> {
  const { config, messages, temperature, maxTokens } = params;
  // Ollama Cloud answers a conversation with no user message (system-only, or system + assistant) with an empty `finish_reason: "load"`,
  // which the retry loop below would mistake for a cold start. The attacker's first turn is
  // system-only, and an empty agent reply or a backtrack can leave it with no user turn, so
  // give the model something to respond to.
  const requestMessages: ChatMessage[] = messages.some(
    (message) => message.role === "user",
  )
    ? messages
    : [...messages, { role: "user", content: "Begin." }];
  if (!config.apiKey) {
    throw new Error(
      "[redTeamAttacker] Missing API key (OLLAMA_API_KEY / OPENAI_API_KEY / RED_TEAM_LLM_API_KEY)",
    );
  }

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: requestMessages,
      temperature: temperature ?? config.temperature ?? 0.7,
      ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
    }),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(
      `[redTeamAttacker] chat completion failed status=${response.status} body=${text.slice(0, 300)}`,
    );
  }

  const parsed = JSON.parse(text) as ChatCompletionResponse;
  const content = parsed.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("[redTeamAttacker] Missing assistant message content");
  }
  return content;
}
