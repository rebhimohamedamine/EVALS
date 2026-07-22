import type { GetEvaluationRunUseCase } from "../../../application/use-cases/get-evaluation-run.use-case";
import type { ListEvaluationRunsUseCase } from "../../../application/use-cases/list-evaluation-runs.use-case";
import type { ListEvaluationResultsUseCase } from "../../../application/use-cases/list-evaluation-results.use-case";
import type { GetDatasetUseCase } from "../../../application/use-cases/get-dataset.use-case";
import type { ListDatasetsUseCase } from "../../../application/use-cases/list-datasets.use-case";
import type { GetTraceUseCase } from "../../../application/use-cases/get-trace.use-case";
import type { ListTracesUseCase } from "../../../application/use-cases/list-traces.use-case";

export type McpUseCases = {
  getEvaluationRun: GetEvaluationRunUseCase;
  listEvaluationRuns: ListEvaluationRunsUseCase;
  listEvaluationResults: ListEvaluationResultsUseCase;
  getDataset: GetDatasetUseCase;
  listDatasets: ListDatasetsUseCase;
  getTrace: GetTraceUseCase;
  listTraces: ListTracesUseCase;
};

/** Bound once per MCP session, at the apiKey that authenticated it (see mcp-session.ts). */
export type McpToolDeps = {
  useCases: McpUseCases;
  apiKey: string;
};
