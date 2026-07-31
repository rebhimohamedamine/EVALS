import { getLogger } from "../../lib/logger";
import type {
  JudgeResponse,
  LLMJudgeClient,
} from "../../application/use-cases/judge-interaction.use-case";
import type { MetricDetailValue } from "../../domain/evaluation";
import {
  calculateWeightedSummedScore,
  type ChatCompletionLogprobToken,
  type ChatCompletionWithLogprobs,
} from "../../application/g-eval-scoring";

type JudgeInput = Parameters<LLMJudgeClient["judge"]>[0];

type RemoteJudgeResponse = {
  model: string;
  overall_confidence?: number;
  metrics: Array<{
    metric_name: string;
    score: number;
    label?: string | null;
    reason?: string | null;
    details?: Record<string, MetricDetailValue>;
  }>;
};

class StubJudgeClient implements LLMJudgeClient {
  async judge(input: JudgeInput): Promise<JudgeResponse> {
    const logger = await getLogger();
    logger.warn(
      {
        taskType: input.interaction.task_type,
        rubricId: input.rubric.id,
      },
      "[judge] Using stub LLM judge client (no JUDGE_API_URL configured)",
    );

    return {
      model: "stub-judge",
      overallConfidence: 0.1,
      metrics: input.rubric.metrics.map((metric) => ({
        metricName: metric.name,
        score: 0.5,
        label: "uncertain",
        reason: "stubbed judge",
        details: {},
      })),
    };
  }
}
//TODO: To be abstracted for multiple models

class AzureJudgeClient implements LLMJudgeClient {
  constructor(
    private readonly resourceName: string,
    private readonly deployment: string,
    private readonly apiKey: string,
    private readonly apiVersion: string,
  ) {}

  async judge(input: JudgeInput): Promise<JudgeResponse> {
    const url = `https://${this.resourceName}.openai.azure.com/openai/deployments/${this.deployment}/chat/completions?api-version=${this.apiVersion}`;

    const temperatureRaw = process.env["JUDGE_TEMPERATURE"];
    const topPRaw = process.env["JUDGE_TOP_P"];
    const seedRaw = process.env["JUDGE_SEED"];
    const responseFormat = process.env["JUDGE_RESPONSE_FORMAT"];

    const body: Record<string, unknown> = {
      messages: [
        { role: "system", content: input.prompt.system },
        { role: "user", content: input.prompt.user },
      ],
      max_completion_tokens: 512,
    };

    // Determinism knobs (opt-in; some Azure deployments reject these params).
    if (temperatureRaw !== undefined)
      body["temperature"] = Number(temperatureRaw);
    if (topPRaw !== undefined) body["top_p"] = Number(topPRaw);
    if (seedRaw !== undefined) body["seed"] = Number(seedRaw);
    if (responseFormat === "json_object") {
      body["response_format"] = { type: "json_object" };
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": this.apiKey,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Azure judge request failed with status ${res.status}: ${res.statusText}${
          text ? ` | body: ${text}` : ""
        }`,
      );
    }

    const raw = (await res.json()) as {
      choices?: Array<{
        message?: { content?: string | null };
      }>;
    };

    const content =
      raw.choices && raw.choices[0] && raw.choices[0].message?.content;
    if (typeof content !== "string") {
      throw new Error("Azure judge response missing assistant content");
    }

    let json: RemoteJudgeResponse;
    try {
      json = JSON.parse(content) as RemoteJudgeResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        model: "azure-judge",
        overallConfidence: 0.0,
        metrics: input.rubric.metrics.map((m) => ({
          metricName: m.name,
          score: 0.5,
          label: "uncertain",
          reason: `invalid judge JSON: ${message}`,
          details: { raw: content.slice(0, 2000) },
        })),
      };
    }

    return {
      model: json.model,
      overallConfidence:
        typeof json.overall_confidence === "number"
          ? json.overall_confidence
          : null,
      metrics: json.metrics.map((m) => ({
        metricName: m.metric_name,
        score: m.score,
        label: m.label ?? null,
        reason: m.reason ?? null,
        details: m.details ?? {},
      })),
    };
  }
}

class HttpLLMJudgeClient implements LLMJudgeClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string | undefined,
  ) {}

  async judge(input: JudgeInput): Promise<JudgeResponse> {
    const body = {
      rubric_id: input.rubric.id,
      rubric_version: input.rubric.version,
      task_type: input.interaction.task_type,
      metrics: input.rubric.metrics.map((m: { name: string }) => m.name),
      prompt: input.prompt,
      interaction: {
        id: input.interaction.id,
        env: input.interaction.env,
        app: input.interaction.app,
        agent_name: input.interaction.agent_name,
        agent_version: input.interaction.agent_version,
        model_name: input.interaction.model_name,
        model_version: input.interaction.model_version,
        payload: input.interaction.payload,
        created_at: input.interaction.created_at,
      },
    };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (this.apiKey) {
      headers["Authorization"] = `Bearer ${this.apiKey}`;
    }

    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw new Error(
        `Judge API request failed with status ${res.status}: ${res.statusText}`,
      );
    }

    const json = (await res.json()) as RemoteJudgeResponse;

    return {
      model: json.model,
      overallConfidence:
        typeof json.overall_confidence === "number"
          ? json.overall_confidence
          : null,
      metrics: json.metrics.map((m) => ({
        metricName: m.metric_name,
        score: m.score,
        label: m.label ?? null,
        reason: m.reason ?? null,
        details: m.details ?? {},
      })),
    };
  }
}

class OpenAICompatibleJudgeClient implements LLMJudgeClient {
  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
    private readonly apiKey: string | undefined,
  ) {}

  async judge(input: JudgeInput): Promise<JudgeResponse> {
    const temperatureRaw = process.env["JUDGE_TEMPERATURE"];
    const topPRaw = process.env["JUDGE_TOP_P"];
    const seedRaw = process.env["JUDGE_SEED"];
    const responseFormat = process.env["JUDGE_RESPONSE_FORMAT"];

    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: "system", content: input.prompt.system },
        { role: "user", content: input.prompt.user },
      ],
      max_tokens: Number(process.env["JUDGE_MAX_TOKENS"] ?? "512"),
      stream: false,
    };

    if (temperatureRaw !== undefined)
      body["temperature"] = Number(temperatureRaw);
    if (topPRaw !== undefined) body["top_p"] = Number(topPRaw);
    if (seedRaw !== undefined) body["seed"] = Number(seedRaw);
    if (responseFormat === "json_object") {
      body["response_format"] = { type: "json_object" };
    }
    if (input.topLogprobs) {
      body["logprobs"] = true;
      body["top_logprobs"] = input.topLogprobs;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers["Authorization"] = `Bearer ${this.apiKey}`;
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `OpenAI-compatible judge request failed with status ${res.status}: ${
          res.statusText
        }${text ? ` | body: ${text}` : ""}`,
      );
    }

    const raw = (await res.json()) as {
      choices?: Array<{
        message?: { content?: string | null };
        logprobs?: { content?: ChatCompletionLogprobToken[] | null } | null;
      }>;
    };

    const content =
      raw.choices && raw.choices[0] && raw.choices[0].message?.content;
    if (typeof content !== "string") {
      throw new Error("OpenAI-compatible judge response missing assistant content");
    }

    let json: RemoteJudgeResponse;
    try {
      json = JSON.parse(stripMarkdownJson(content)) as RemoteJudgeResponse;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        model: this.model,
        overallConfidence: 0.0,
        metrics: input.rubric.metrics.map((m) => ({
          metricName: m.name,
          score: 0.5,
          label: "uncertain",
          reason: `invalid judge JSON: ${message}`,
          details: { raw: content.slice(0, 2000) },
        })),
      };
    }

    return {
      model: this.model,
      overallConfidence:
        typeof json.overall_confidence === "number"
          ? json.overall_confidence
          : null,
      metrics: json.metrics.map((m) => {
        if (!input.topLogprobs) {
          return {
            metricName: m.metric_name,
            score: m.score,
            label: m.label ?? null,
            reason: m.reason ?? null,
            details: m.details ?? {},
          };
        }

        const weighted = calculateWeightedSummedScore({
          rawScore: m.score,
          response: raw as ChatCompletionWithLogprobs,
        });
        return {
          metricName: m.metric_name,
          score: weighted.score,
          label: m.label ?? null,
          reason: m.reason ?? null,
          details: { ...(m.details ?? {}), g_eval_weighted: weighted.usedLogprobWeighting },
        };
      }),
    };
  }
}

function stripMarkdownJson(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1]!.trim() : trimmed;
}

function parseProviderModel(value: string | undefined): {
  provider: string | null;
  model: string | null;
} {
  const raw = value?.trim();
  if (!raw) return { provider: null, model: null };
  const slash = raw.indexOf("/");
  if (slash === -1) return { provider: null, model: raw };
  return {
    provider: raw.slice(0, slash),
    model: raw.slice(slash + 1),
  };
}

export function createLLMJudgeClient(): LLMJudgeClient {
  const baseUrl = process.env["JUDGE_API_URL"];
  const apiKey = process.env["JUDGE_API_KEY"];

  if (baseUrl) {
    return new HttpLLMJudgeClient(baseUrl, apiKey);
  }

  const azureApiKey = process.env["AZURE_API_KEY"];
  const azureResource = process.env["AZURE_RESOURCE_NAME"];
  const azureDeployment = process.env["AZURE_OPENAI_DEPLOYMENT"];
  const azureApiVersion =
    process.env["AZURE_API_VERSION"] ?? "2024-02-15-preview";

  if (azureApiKey && azureResource && azureDeployment) {
    return new AzureJudgeClient(
      azureResource,
      azureDeployment,
      azureApiKey,
      azureApiVersion,
    );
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

  if ((provider === "ollama" || provider === "ollama-cloud") && model) {
    const ollamaApiKey =
      process.env["EVAL_LLM_JUDGE_API_KEY"] ??
      process.env["JUDGE_API_KEY"] ??
      process.env["OLLAMA_CLOUD_API_KEY"] ??
      process.env["OLLAMA_API_KEY"];
    if (provider === "ollama-cloud" && !ollamaApiKey) {
      if (process.env["NODE_ENV"] === "production") {
        throw new Error(
          "[judge] Ollama Cloud judge selected but no API key was configured. Set EVAL_LLM_JUDGE_API_KEY or OLLAMA_CLOUD_API_KEY.",
        );
      }
      return new StubJudgeClient();
    }

    const ollamaBaseUrl =
      process.env["EVAL_LLM_JUDGE_BASE_URL"] ??
      process.env["JUDGE_BASE_URL"] ??
      (provider === "ollama-cloud"
        ? process.env["OLLAMA_CLOUD_BASE_URL"]
        : process.env["OLLAMA_BASE_URL"]) ??
      (provider === "ollama-cloud"
        ? "https://ollama.com/v1"
        : "http://localhost:11434/v1");
    return new OpenAICompatibleJudgeClient(
      ollamaBaseUrl.replace(/\/$/, ""),
      model,
      ollamaApiKey,
    );
  }

  if (process.env["NODE_ENV"] === "production") {
    throw new Error(
      "[judge] No judge configured. Set JUDGE_API_URL, AZURE_* env vars, or EVAL_LLM_JUDGE_MODEL/JUDGE_MODEL with Ollama env vars.",
    );
  }

  return new StubJudgeClient();
}

export function isLLMJudgeClientConfigured(): boolean {
  if (process.env["JUDGE_API_URL"]) return true;
  if (
    process.env["AZURE_API_KEY"] &&
    process.env["AZURE_RESOURCE_NAME"] &&
    process.env["AZURE_OPENAI_DEPLOYMENT"]
  ) {
    return true;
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
  if (!model) return false;

  if (provider === "ollama-cloud") {
    return Boolean(
      process.env["EVAL_LLM_JUDGE_API_KEY"] ??
        process.env["JUDGE_API_KEY"] ??
        process.env["OLLAMA_CLOUD_API_KEY"] ??
        process.env["OLLAMA_API_KEY"],
    );
  }

  return provider === "ollama";
}
