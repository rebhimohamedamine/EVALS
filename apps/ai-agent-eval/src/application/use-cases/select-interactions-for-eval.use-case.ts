import type postgres from "postgres";
import type { InteractionEnv, InteractionId } from "../../domain/interaction";
import { getRubric } from "../../rubrics";

export type InteractionForEval = {
  id: InteractionId;
  taskType: string;
  env: InteractionEnv;
};

export type SelectInteractionsForEvalParams = {
  limit: number;
  taskType?: string;
  allowedEnvs?: string[];
};

export class SelectInteractionsForEvalUseCase {
  constructor(private readonly sql: postgres.Sql) {}

  async execute(
    params: SelectInteractionsForEvalParams,
  ): Promise<InteractionForEval[]> {
    const limit = Math.max(1, Math.min(params.limit, 500));

    const allowedEnvs =
      params.allowedEnvs ??
      (process.env["INTERACTION_EVAL_ENVS"]
        ?.split(",")
        .map((v) => v.trim()) || ["prod"]);

    const rows = await this.sql<
      {
        id: InteractionId;
        task_type: string;
        env: string;
      }[]
    >`
      SELECT i.id, i.task_type, i.env
      FROM interactions i
      WHERE i.env = ANY(${this.sql(allowedEnvs)}::text[])
        AND (${params.taskType ?? null}::text IS NULL OR i.task_type = ${
          params.taskType ?? null
        })
        AND NOT EXISTS (
          SELECT 1
          FROM interaction_evals e
          WHERE e.interaction_id = i.id
        )
      ORDER BY i.created_at DESC
      LIMIT ${limit}
    `;

    return rows
      .filter((row) => getRubric(row.task_type) !== null)
      .map((row) => ({
        id: row.id,
        taskType: row.task_type,
        env: row.env as InteractionEnv,
      }));
  }
}
