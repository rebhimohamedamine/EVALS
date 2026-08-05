import type {
  EvaluationRepository,
  ListRunsFilter,
} from "../../domain/ports/evaluation-repository.port";
import type {
  EvaluationRun,
  EvaluationRunId,
  EvaluationResult,
  EvaluationRunStatus,
} from "../../domain/evaluation";

export class InMemoryEvaluationRepository implements EvaluationRepository {
  private readonly runs = new Map<string, EvaluationRun>();
  private readonly results: EvaluationResult[] = [];

  async saveRun(run: EvaluationRun): Promise<void> {
    this.runs.set(run.id, run);
  }

  async updateRun(run: EvaluationRun): Promise<void> {
    this.runs.set(run.id, run);
  }

  async findRunById(id: EvaluationRunId): Promise<EvaluationRun | null> {
    return this.runs.get(id) ?? null;
  }

  async listRuns(filter?: ListRunsFilter): Promise<EvaluationRun[]> {
    const all = Array.from(this.runs.values()).sort((a, b) =>
      a.createdAt > b.createdAt ? -1 : 1,
    );
    if (filter?.datasetIds !== undefined) {
      const datasetIds = filter.datasetIds;
      return all.filter((r) => datasetIds.includes(r.datasetId));
    }
    return filter?.datasetId
      ? all.filter((r) => r.datasetId === filter.datasetId)
      : all;
  }

  // Upserts by (runId, exampleId) so resubmitting a case's result (e.g.
  // rerunning one previously failed case) replaces the prior row instead of
  // accumulating a duplicate — mirrors the Postgres repo's ON CONFLICT.
  async saveResult(result: EvaluationResult): Promise<void> {
    const idx = this.results.findIndex(
      (r) => r.runId === result.runId && r.exampleId === result.exampleId,
    );
    const withUpdatedAt = { ...result, updatedAt: new Date() };
    if (idx >= 0) {
      this.results[idx] = {
        ...withUpdatedAt,
        id: this.results[idx]!.id,
        createdAt: this.results[idx]!.createdAt,
      };
    } else {
      this.results.push(withUpdatedAt);
    }
  }

  // `includeRawArtifacts` only matters for the Postgres backend; results
  // already live in memory here either way.
  async listResults(runId: EvaluationRunId): Promise<EvaluationResult[]> {
    return this.results.filter((r) => r.runId === runId);
  }

  async updateRunStatus(
    id: EvaluationRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<EvaluationRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void> {
    const run = this.runs.get(id);
    if (!run) return;
    this.runs.set(id, { ...run, status, ...(patch ?? {}) });
  }
}
