import type postgres from "postgres";
import type { InteractionEnv, InteractionId } from "../../domain/interaction";

export type RecentInteractionEval = {
  id: string;
  interactionId: InteractionId;
  taskType: string;
  env: InteractionEnv;
  app: string;
  agentName: string;
  agentVersion: string;
  modelName: string;
  metricName: string;
  score: number;
  label: string | null;
  reason: string | null;
  createdAt: Date;
};

export class ListRecentInteractionEvalsUseCase {
  constructor(private readonly sql: postgres.Sql) {}

  async execute(limit: number): Promise<RecentInteractionEval[]> {
    const safeLimit = Math.max(1, Math.min(limit, 500));

    const rows = await this.sql<
      {
        id: string;
        interaction_id: InteractionId;
        task_type: string;
        env: string;
        app: string;
        agent_name: string;
        agent_version: string;
        model_name: string;
        metric_name: string;
        score: number;
        label: string | null;
        reason: string | null;
        created_at: Date;
      }[]
    >`
      SELECT
        e.id,
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        e.metric_name,
        e.score,
        e.label,
        e.reason,
        e.created_at
      FROM interaction_evals e
      JOIN interactions i ON i.id = e.interaction_id
      ORDER BY e.created_at DESC
      LIMIT ${safeLimit}
    `;

    return rows.map((row) => ({
      id: row.id,
      interactionId: row.interaction_id,
      taskType: row.task_type,
      env: row.env as InteractionEnv,
      app: row.app,
      agentName: row.agent_name,
      agentVersion: row.agent_version,
      modelName: row.model_name,
      metricName: row.metric_name,
      score: row.score,
      label: row.label,
      reason: row.reason,
      createdAt: row.created_at,
    }));
  }
}
