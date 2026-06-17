import type { EvaluationResult } from "../../domain/evaluation";
import type { ClickHouseClient } from "./client";

export async function writeEvalResultsToClickHouse(params: {
  client: ClickHouseClient;
  projectId: string;
  results: EvaluationResult[];
}): Promise<void> {
  if (params.results.length === 0) return;
  const updatedAt = new Date();
  await params.client.insertJsonEachRow({
    table: "eval_results",
    rows: params.results.map((result) => ({
      ProjectId: params.projectId,
      RunId: result.runId,
      ResultId: result.id,
      ExampleId: result.exampleId,
      AgentOutput: result.agentOutput,
      Metrics: JSON.stringify(result.metrics),
      CreatedAt: formatDateTime64(result.createdAt),
      UpdatedAt: formatDateTime64(updatedAt),
    })),
  });
}

function formatDateTime64(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "");
}
