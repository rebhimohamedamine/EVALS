import type postgres from "postgres";
import type { Logger } from "pino";
import type { InteractionEnv, InteractionId } from "../../domain/interaction";
import type { MetricDetailValue, MetricResult } from "../../domain/evaluation";
import type { Rubric } from "../../rubrics";
import { getRubric } from "../../rubrics";
import { newInteractionEvalId } from "../../domain/interaction";

export type JudgeInteractionParams = {
  interactionId: InteractionId;
};

export type JudgeInteractionResult = {
  interactionId: InteractionId;
  metrics: MetricResult[];
};

type InteractionRow = {
  id: InteractionId;
  task_type: string;
  env: InteractionEnv;
  app: string;
  agent_name: string;
  agent_version: string;
  model_name: string;
  model_version: string | null;
  payload: unknown;
  created_at: Date;
};

export type JudgeMetricInput = {
  metricName: string;
  score: number;
  label?: string | null;
  reason?: string | null;
  details?: Record<string, MetricDetailValue>;
};

export type JudgeResponse = {
  model: string;
  overallConfidence: number | null;
  metrics: JudgeMetricInput[];
};

export interface LLMJudgeClient {
  judge(input: {
    rubric: Rubric;
    interaction: InteractionRow;
    prompt: { system: string; user: string };
    topLogprobs?: number;
  }): Promise<JudgeResponse>;
}

export class JudgeInteractionUseCase {
  constructor(
    private readonly sql: postgres.Sql,
    private readonly judgeClient: LLMJudgeClient,
    private readonly logger?: Logger,
  ) {}

  async execute(
    params: JudgeInteractionParams,
  ): Promise<JudgeInteractionResult> {
    const rows = await this.sql<InteractionRow[]>`
      SELECT
        id,
        task_type,
        env,
        app,
        agent_name,
        agent_version,
        model_name,
        model_version,
        payload,
        created_at
      FROM interactions
      WHERE id = ${params.interactionId}
    `;

    const interaction = rows[0];
    if (!interaction) {
      throw new Error("Interaction not found");
    }

    const rubric = getRubric(interaction.task_type);
    if (!rubric) {
      return {
        interactionId: params.interactionId,
        metrics: [],
      };
    }

    const prompt = rubric.buildPrompt({
      id: interaction.id,
      timestamp: interaction.created_at,
      tenantId: null,
      app: interaction.app,
      env: interaction.env,
      agentName: interaction.agent_name,
      agentVersion: interaction.agent_version,
      modelName: interaction.model_name,
      modelVersion: interaction.model_version,
      sessionId: null,
      turnIndex: null,
      taskType: interaction.task_type,
      payload: interaction.payload,
    });

    const payload = interaction.payload as
      | {
          user_message?: string;
          assistant_message?: string;
          tool_calls?: Array<{
            tool_name?: string;
            arguments?: unknown;
            result_summary?: string;
            error?: string;
          }>;
        }
      | undefined;

    const userMessage = payload?.user_message ?? "";
    const assistantMessage = payload?.assistant_message ?? "";

    const hasUserMessage = userMessage.length > 0;
    const hasAssistantMessage = assistantMessage.length > 0;

    const toolCallCount = payload?.tool_calls?.length ?? 0;

    this.logger?.debug(
      {
        interactionId: params.interactionId,
        taskType: interaction.task_type,
        env: interaction.env,
        app: interaction.app,
        hasUserMessage,
        userMessageLength: userMessage.length,
        hasAssistantMessage,
        assistantMessageLength: assistantMessage.length,
        toolCallCount,
      },
      "[judge-usecase] judge.start",
    );

    const response = await this.judgeClient.judge({
      rubric,
      interaction,
      prompt,
    });

    this.logger?.debug(
      {
        interactionId: params.interactionId,
        judgeModel: response.model,
        overallConfidence: response.overallConfidence,
        metrics: response.metrics.map((m) => ({
          metricName: m.metricName,
          score: m.score,
          label: m.label,
        })),
      },
      "[judge-usecase] judge.finish",
    );

    for (const metric of response.metrics) {
      await this.sql`
        INSERT INTO interaction_evals (
          id,
          interaction_id,
          metric_name,
          rubric_id,
          rubric_version,
          judge_model,
          score,
          label,
          reason,
          details
        )
        VALUES (
          ${newInteractionEvalId()},
          ${interaction.id},
          ${metric.metricName},
          ${rubric.id},
          ${rubric.version},
          ${response.model},
          ${metric.score},
          ${metric.label ?? null},
          ${metric.reason ?? null},
          ${this.sql.json({
            ...(metric.details ?? {}),
            ...(response.overallConfidence === null
              ? {}
              : { overall_confidence: response.overallConfidence }),
          } as unknown as postgres.JSONValue)}
        )
        ON CONFLICT (interaction_id, metric_name, rubric_id, rubric_version)
        DO NOTHING
      `;
    }

    const judgeMetrics: MetricResult[] = response.metrics.map((metric) => ({
      metric: metric.metricName as never,
      category: "overall",
      score: metric.score,
      passed: metric.score >= 0.5,
      detail: metric.reason ?? undefined,
    }));

    return {
      interactionId: params.interactionId,
      metrics: judgeMetrics,
    };
  }
}
