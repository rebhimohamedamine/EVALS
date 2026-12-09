import { describe, expect, it, vi } from "vitest";
import {
  createDataset,
  createDatasetExample,
  createEvaluationRun,
  type EvaluationResult,
} from "../../../domain/evaluation";
import type { AgentExecutorPort } from "../../../domain/ports/agent-executor.port";
import type { DatasetRepository } from "../../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../../domain/ports/evaluation-repository.port";
import { ExecuteEvaluationRunUseCase } from "../execute-evaluation-run.use-case";

describe("ExecuteEvaluationRunUseCase", () => {
  it("scores agent URL runs through artifact extraction and the metric router", async () => {
    const sql = "SELECT COUNT(*) FROM widgets WHERE status = 'active'";
    const dataset = createDataset({ name: "SQL cases" });
    const example = createDatasetExample({
      datasetId: dataset.id,
      input: "How many active widgets are there?",
      goldenOutput: sql,
    });
    const run = createEvaluationRun({
      datasetId: dataset.id,
      agentVersion: "v1",
      agentUrl: "http://agent.test",
      metrics: { sql: ["sql_normalized_match"] },
    });
    const savedResults: EvaluationResult[] = [];

    const datasetRepo = {
      listExamples: vi.fn(async () => [example]),
      findDatasetById: vi.fn(async () => dataset),
    } as unknown as DatasetRepository;
    const evalRepo = {
      findRunById: vi.fn(async () => run),
      updateRunStatus: vi.fn(async () => undefined),
      saveResult: vi.fn(async (result: EvaluationResult) => {
        savedResults.push(result);
      }),
      listResults: vi.fn(async () => savedResults),
      listResultExampleIds: vi.fn(async () =>
        savedResults.map((result) => result.exampleId),
      ),
    } as unknown as EvaluationRepository;
    const agentExecutor: AgentExecutorPort = {
      executeAgent: vi.fn(async () => ({
        output: `The query is:\n\`\`\`sql\n${sql}\n\`\`\``,
      })),
    };

    const result = await new ExecuteEvaluationRunUseCase(
      datasetRepo,
      evalRepo,
      agentExecutor,
    ).execute(run.id);

    expect(result).toMatchObject({ completed: 1, failed: 0 });
    expect(savedResults[0]?.metrics).toEqual([
      expect.objectContaining({
        metric: "sql_normalized_match",
        score: 1,
        passed: true,
      }),
    ]);
    expect(savedResults[0]?.metadata?.["artifacts"]).toMatchObject({ sql });
  });
});
