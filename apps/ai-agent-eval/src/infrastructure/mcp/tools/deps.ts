import type { GetEvaluationRunUseCase } from "../../../application/use-cases/get-evaluation-run.use-case";
import type { ListEvaluationRunsUseCase } from "../../../application/use-cases/list-evaluation-runs.use-case";
import type { ListEvaluationResultsUseCase } from "../../../application/use-cases/list-evaluation-results.use-case";
import type { ListEvaluationRunSummariesUseCase } from "../../../application/use-cases/list-evaluation-run-summaries.use-case";
import type { CompareVersionsUseCase } from "../../../application/use-cases/compare-versions.use-case";
import type { GetDatasetUseCase } from "../../../application/use-cases/get-dataset.use-case";
import type { ListDatasetsUseCase } from "../../../application/use-cases/list-datasets.use-case";
import type { GetTraceUseCase } from "../../../application/use-cases/get-trace.use-case";
import type { ListTracesUseCase } from "../../../application/use-cases/list-traces.use-case";
import type { StartEvaluationRunUseCase } from "../../../application/use-cases/start-evaluation-run.use-case";
import type { ExecuteEvaluationInlineUseCase } from "../../../application/use-cases/execute-evaluation-inline.use-case";
import type { RunDiagnosticScanUseCase } from "../../../application/use-cases/run-diagnostic-scan.use-case";
import type { VerifyDiagnosticFixUseCase } from "../../../application/use-cases/verify-diagnostic-fix.use-case";
import type { DiagnosticStore } from "../../persistence/diagnostic.store";

export type McpUseCases = {
  getEvaluationRun: GetEvaluationRunUseCase;
  listEvaluationRuns: ListEvaluationRunsUseCase;
  listEvaluationResults: ListEvaluationResultsUseCase;
  listEvaluationRunSummaries: ListEvaluationRunSummariesUseCase;
  compareVersions: CompareVersionsUseCase;
  getDataset: GetDatasetUseCase;
  listDatasets: ListDatasetsUseCase;
  getTrace: GetTraceUseCase;
  listTraces: ListTracesUseCase;
  startEvaluationRun: StartEvaluationRunUseCase;
  executeEvaluationInline: ExecuteEvaluationInlineUseCase;
  diagnosticStore: DiagnosticStore;
  runDiagnosticScan: RunDiagnosticScanUseCase;
  verifyDiagnosticFix: VerifyDiagnosticFixUseCase;
};

/** Bound once per MCP session, at the apiKey that authenticated it (see mcp-session.ts). */
export type McpToolDeps = {
  useCases: McpUseCases;
  apiKey: string;
};
