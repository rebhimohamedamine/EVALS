import type {
  EvaluationRun,
  EvaluationRunId,
  EvaluationResult,
  EvaluationRunStatus,
} from "../evaluation";

export type ListRunsFilter = {
  datasetId?: string;
  datasetIds?: readonly string[];
};

export interface EvaluationRepository {
  saveRun(run: EvaluationRun): Promise<void>;
  updateRun(run: EvaluationRun): Promise<void>;
  findRunById(id: EvaluationRunId): Promise<EvaluationRun | null>;
  listRuns(filter?: ListRunsFilter): Promise<EvaluationRun[]>;
  saveResult(result: EvaluationResult): Promise<void>;
  /**
   * `includeRawArtifacts: false` drops `metadata.artifacts.rawResponse`,
   * `metadata.artifacts.toolCalls`, and `metadata.connectorResponse.results`
   * — raw agent/connector payloads that can run to several hundred KB per
   * case. Safe for any endpoint that only *displays* results (e.g. the
   * benchmark detail view's summary/case list), since none of those fields
   * feed anything on the display path.
   *
   * Do NOT default this to `false` or apply it to `GET /runs/:runId/results`:
   * that endpoint backs the tracing SDK's `recomputeMetrics` (rescore a
   * prior run's outputs against a new metrics config without re-invoking the
   * agent) — it forwards `metadata.connectorResponse` into a fresh
   * `executeInline` call, where `chart-extractor.ts`/`tool-calls-extractor.ts`
   * parse `connectorResponse.results[].trace.steps` back out of it to derive
   * chart/tool-call metrics. Stripping it there would silently degrade
   * rescoring for any run whose results were fetched with this flag on.
   */
  listResults(
    runId: EvaluationRunId,
    options?: { includeRawArtifacts?: boolean },
  ): Promise<EvaluationResult[]>;
  updateRunStatus(
    id: EvaluationRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<EvaluationRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void>;
}
