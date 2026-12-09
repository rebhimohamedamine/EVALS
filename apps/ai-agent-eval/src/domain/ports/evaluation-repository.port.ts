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
    options?: {
      includeRawArtifacts?: boolean;
      /** When set, only these result row ids are returned (page hydrate). */
      resultIds?: readonly string[];
    },
  ): Promise<EvaluationResult[]>;
  /**
   * Just the `example_id` column for every result of a run — for
   * completeness checks (did every dataset example get scored?) that don't
   * need anything else. `includeRawArtifacts: false` still touches every
   * row's full `metadata` JSONB to strip a couple of keys back out of it
   * (Postgres has to detoast the whole value either way); this skips the
   * `metadata`/`agent_output`/`metrics` columns entirely, so it stays cheap
   * even on a run whose results carry large raw connector/agent payloads.
   */
  listResultExampleIds(runId: EvaluationRunId): Promise<string[]>;
  updateRunStatus(
    id: EvaluationRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<EvaluationRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void>;
}
