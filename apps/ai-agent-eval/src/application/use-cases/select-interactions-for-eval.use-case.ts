import type postgres from "postgres";
import type { InteractionEnv, InteractionId } from "../../domain/interaction";
import { getRubric } from "../../rubrics";

export type InteractionForEval = {
  id: InteractionId;
  taskType: string;
  env: InteractionEnv;
};

type InteractionEvalVersionRow = {
  interaction_id: InteractionId;
  metric_name: string;
  rubric_id: string;
  rubric_version: string;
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
      WHERE i.env = ANY(${allowedEnvs})
        AND (${params.taskType ?? null}::text IS NULL OR i.task_type = ${
          params.taskType ?? null
        })
      ORDER BY i.created_at ASC
      LIMIT ${limit}
    `;

    const candidates = rows.filter((row) => getRubric(row.task_type) !== null);
    if (candidates.length === 0) return [];

    const evalRows = await this.sql<InteractionEvalVersionRow[]>`
      SELECT interaction_id, metric_name, rubric_id, rubric_version
      FROM interaction_evals
      WHERE interaction_id = ANY(${candidates.map((c) => c.id)})
    `;

    const evalsByInteractionId = new Map<string, InteractionEvalVersionRow[]>();
    for (const r of evalRows) {
      const key = String(r.interaction_id);
      const list = evalsByInteractionId.get(key) ?? [];
      list.push(r);
      evalsByInteractionId.set(key, list);
    }

    return candidates
      .filter((row) => {
        const rubric = getRubric(row.task_type);
        if (!rubric) return false;
        const expectedMetricNames = new Set(rubric.metrics.map((m) => m.name));
        const existing = evalsByInteractionId.get(String(row.id)) ?? [];

        const existingMetricNames = new Set(
          existing
            .filter(
              (e) =>
                e.rubric_id === rubric.id &&
                e.rubric_version === rubric.version,
            )
            .map((e) => e.metric_name),
        );

        for (const m of expectedMetricNames) {
          if (!existingMetricNames.has(m)) return true;
        }
        return false;
      })
      .map((row) => ({
        id: row.id,
        taskType: row.task_type,
        env: row.env as InteractionEnv,
      }));
  }
}
