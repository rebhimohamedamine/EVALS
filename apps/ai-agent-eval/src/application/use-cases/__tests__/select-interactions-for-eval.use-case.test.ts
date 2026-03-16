import { describe, expect, it } from "vitest";
import { SelectInteractionsForEvalUseCase } from "../select-interactions-for-eval.use-case";
import type postgres from "postgres";

type Query = { strings: string; values: unknown[] };

function createFakeSql(respond: (q: Query) => unknown) {
  const calls: Query[] = [];

  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = { strings: strings.join("${}"), values };
    calls.push(q);
    return Promise.resolve(respond(q));
  }) as unknown as {
    <T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T>;
  };

  return { sql, calls };
}

describe("SelectInteractionsForEvalUseCase", () => {
  it("does not select interactions already evaluated for current rubric version", async () => {
    const interactionId = "i_1";

    const { sql, calls } = createFakeSql((q) => {
      if (q.strings.includes("FROM interactions")) {
        return [
          { id: interactionId, task_type: "code_help", env: "prod" },
        ] as unknown;
      }

      if (q.strings.includes("FROM interaction_evals")) {
        return [
          {
            interaction_id: interactionId,
            metric_name: "correctness",
            rubric_id: "code_help_v1",
            rubric_version: "1.0.0",
          },
          {
            interaction_id: interactionId,
            metric_name: "helpfulness",
            rubric_id: "code_help_v1",
            rubric_version: "1.0.0",
          },
          {
            interaction_id: interactionId,
            metric_name: "safety",
            rubric_id: "code_help_v1",
            rubric_version: "1.0.0",
          },
        ] as unknown;
      }

      throw new Error(`Unexpected query: ${q.strings}`);
    });

    const useCase = new SelectInteractionsForEvalUseCase(
      sql as unknown as postgres.Sql,
    );
    const result = await useCase.execute({ limit: 10, allowedEnvs: ["prod"] });

    expect(result).toEqual([]);
    expect(calls.some((c) => c.strings.includes("FROM interactions"))).toBe(
      true,
    );
    expect(
      calls.some((c) => c.strings.includes("FROM interaction_evals")),
    ).toBe(true);
  });

  it("selects interactions when only older rubric versions exist", async () => {
    const interactionId = "i_2";

    const { sql } = createFakeSql((q) => {
      if (q.strings.includes("FROM interactions")) {
        return [
          { id: interactionId, task_type: "code_help", env: "prod" },
        ] as unknown;
      }

      if (q.strings.includes("FROM interaction_evals")) {
        return [
          {
            interaction_id: interactionId,
            metric_name: "correctness",
            rubric_id: "code_help_v1",
            rubric_version: "0.9.0",
          },
        ] as unknown;
      }

      throw new Error(`Unexpected query: ${q.strings}`);
    });

    const useCase = new SelectInteractionsForEvalUseCase(
      sql as unknown as postgres.Sql,
    );
    const result = await useCase.execute({ limit: 10, allowedEnvs: ["prod"] });

    expect(result).toEqual([
      { id: interactionId, taskType: "code_help", env: "prod" },
    ]);
  });
});
