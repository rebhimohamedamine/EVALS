import type {
  DatasetExampleId,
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

/** Resolves and authorizes a single case (its dataset example + its result). Shared by get_case/explain_case. */
export async function resolveCase(
  deps: McpToolDeps,
  runId: EvaluationRunId,
  exampleId: DatasetExampleId,
) {
  const run = await deps.useCases.getEvaluationRun.execute(runId);
  const { examples } = await authorizeDataset(deps, run.datasetId);
  const example = examples.find((item) => item.id === exampleId);
  if (!example) {
    throw new Error(`Example not found in run's dataset: ${exampleId}`);
  }

  const results = await deps.useCases.listEvaluationResults.execute(runId);
  const result = results.find((item) => item.exampleId === exampleId);
  if (!result) {
    throw new Error(`No result for example ${exampleId} in run ${runId}`);
  }

  return { run, example, result };
}
