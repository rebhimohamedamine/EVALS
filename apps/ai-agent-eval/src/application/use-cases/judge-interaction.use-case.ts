import type postgres from "postgres";
import type { InteractionId } from "../../domain/interaction";
import type { MetricResult } from "../../domain/evaluation";

export type JudgeInteractionParams = {
  interactionId: InteractionId;
};

export type JudgeInteractionResult = {
  interactionId: InteractionId;
  metrics: MetricResult[];
};

export class JudgeInteractionUseCase {
  constructor(private readonly sql: postgres.Sql) {}

  async execute(
    params: JudgeInteractionParams,
  ): Promise<JudgeInteractionResult> {
    const rows = await this.sql<
      { payload: unknown }[]
    >`SELECT payload FROM interactions WHERE id = ${params.interactionId}`;

    if (!rows[0]) {
      throw new Error("Interaction not found");
    }

    // TODO: Implement LLM-as-judge using payload once provider wiring is decided.
    // For now, this is a stub that returns no metrics.
    return {
      interactionId: params.interactionId,
      metrics: [],
    };
  }
}
