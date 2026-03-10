import { getLogger } from "../../lib/logger";
import type {
  JudgeResponse,
  LLMJudgeClient,
} from "../../application/use-cases/judge-interaction.use-case";

type JudgeInput = Parameters<LLMJudgeClient["judge"]>[0];

type RemoteJudgeResponse = {
  model: string;
  metrics: Array<{
    metric_name: string;
    score: number;
    label?: string | null;
    reason?: string | null;
    details?: Record<string, unknown>;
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
      metrics: input.rubric.metrics.map((metric) => ({
        metricName: metric.name,
        score: 0.5,
        label: "unknown",
        reason: "stubbed judge",
        details: {},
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

export function createLLMJudgeClient(): LLMJudgeClient {
  const baseUrl = process.env["JUDGE_API_URL"];
  const apiKey = process.env["JUDGE_API_KEY"];

  if (!baseUrl) {
    return new StubJudgeClient();
  }

  return new HttpLLMJudgeClient(baseUrl, apiKey);
}
