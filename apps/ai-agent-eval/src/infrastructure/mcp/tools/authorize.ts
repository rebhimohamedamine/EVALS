import type {
  DatasetId,
  EvaluationRunId,
} from "../../../domain/evaluation";
import { assertProjectAccess } from "../../persistence/project-scope";
import type { McpToolDeps } from "./deps";

/** Mirrors evaluation.controller.ts's authorizeDataset — same rule, same error. */
export async function authorizeDataset(deps: McpToolDeps, datasetId: DatasetId) {
  const result = await deps.useCases.getDataset.execute(datasetId);
  assertProjectAccess({ apiKey: deps.apiKey, projectId: result.dataset.projectId });
  return result;
}

export async function getAuthorizedRun(deps: McpToolDeps, runId: EvaluationRunId) {
  const run = await deps.useCases.getEvaluationRun.execute(runId);
  await authorizeDataset(deps, run.datasetId);
  return run;
}
