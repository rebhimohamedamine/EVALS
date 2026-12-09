import type {
  RepositoryExperimentCaseComparison,
  RepositoryExperimentComparison,
  RepositoryExperimentGuardrailResult,
  RepositoryExperimentResult,
  RepositoryExperimentRun,
  RepositoryExperimentRunManifest,
  RepositoryExperimentRunVariant,
} from "../../domain/repository-experiments";
import { toJsonValue, sqlNull, resolveRepositoryExperimentDatasetId, resolveRepositoryExperimentExecution } from "./postgres-helpers";
import type postgres from "postgres";

type RunRow = {
  id: string;
  repository_id: string;
  experiment_id: string;
  dataset_id: string;
  dataset_name: string;
  status: RepositoryExperimentRun["status"];
  primary_metric: RepositoryExperimentRun["primaryMetric"];
  metrics: string[];
  guardrails: RepositoryExperimentRun["guardrails"];
  guardrail_config: RepositoryExperimentRun["guardrailConfig"] | null;
  execution: RepositoryExperimentRun["execution"];
  runtime: RepositoryExperimentRun["runtime"] | null;
  adapter: RepositoryExperimentRun["adapter"] | null;
  prepare: RepositoryExperimentRun["prepare"] | null;
  server: RepositoryExperimentRun["server"] | null;
  eval: RepositoryExperimentRun["eval"] | null;
  metric_config: RepositoryExperimentRun["metricConfig"] | null;
  model: string | null;
  keep_worktrees: boolean;
  manifest: RepositoryExperimentRunManifest | null;
  comparison: RepositoryExperimentComparison | null;
  case_comparisons: RepositoryExperimentCaseComparison[] | null;
  guardrail_results: RepositoryExperimentGuardrailResult[] | null;
  dataset_snapshot: unknown | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  error_message: string | null;
};

type VariantRow = {
  run_id: string;
  variant_id: string;
  label: string;
  git_ref: string | null;
  git_sha: string | null;
  status: RepositoryExperimentRunVariant["status"];
  result: RepositoryExperimentResult | null;
  repetition_results: RepositoryExperimentResult[] | null;
  logs: string[];
  payload: RepositoryExperimentRunVariant | null;
  started_at: Date | null;
  completed_at: Date | null;
  error_message: string | null;
};

export type ListRepositoryExperimentRunsOptions = {
  repositoryId?: string;
  limit?: number;
  offset?: number;
  /** When false (default for list), variant logs are omitted. */
  includeLogs?: boolean;
};

export class PostgresRepositoryExperimentRunStore {
  constructor(private readonly sql: postgres.Sql) {}

  async saveRun(run: RepositoryExperimentRun): Promise<void> {
    await this.sql`
      INSERT INTO repository_experiment_runs (
        id, repository_id, experiment_id, dataset_id, dataset_name, status,
        primary_metric, metrics, guardrails, guardrail_config, execution,
        runtime, adapter, prepare, server, eval, metric_config, model,
        keep_worktrees, manifest, comparison, case_comparisons, guardrail_results,
        dataset_snapshot, created_at, started_at, completed_at, error_message
      ) VALUES (
        ${run.id},
        ${run.repositoryId},
        ${run.experimentId},
        ${resolveRepositoryExperimentDatasetId(run)},
        ${run.datasetName},
        ${run.status},
        ${this.sql.json(toJsonValue(run.primaryMetric))},
        ${this.sql.json(toJsonValue(run.metrics))},
        ${this.sql.json(toJsonValue(run.guardrails))},
        ${run.guardrailConfig ? this.sql.json(toJsonValue(run.guardrailConfig)) : null},
        ${this.sql.json(toJsonValue(resolveRepositoryExperimentExecution(run)))},
        ${run.runtime ? this.sql.json(toJsonValue(run.runtime)) : null},
        ${run.adapter ? this.sql.json(toJsonValue(run.adapter)) : null},
        ${run.prepare ? this.sql.json(toJsonValue(run.prepare)) : null},
        ${run.server ? this.sql.json(toJsonValue(run.server)) : null},
        ${run.eval ? this.sql.json(toJsonValue(run.eval)) : null},
        ${run.metricConfig ? this.sql.json(toJsonValue(run.metricConfig)) : null},
        ${sqlNull(run.model)},
        ${run.keepWorktrees ?? false},
        ${run.manifest ? this.sql.json(toJsonValue(run.manifest)) : null},
        ${run.comparison ? this.sql.json(toJsonValue(run.comparison)) : null},
        ${run.caseComparisons ? this.sql.json(toJsonValue(run.caseComparisons)) : null},
        ${run.guardrailResults ? this.sql.json(toJsonValue(run.guardrailResults)) : null},
        ${null},
        ${run.createdAt},
        ${sqlNull(run.startedAt)},
        ${sqlNull(run.completedAt)},
        ${sqlNull(run.errorMessage)}
      )
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        primary_metric = EXCLUDED.primary_metric,
        metrics = EXCLUDED.metrics,
        guardrails = EXCLUDED.guardrails,
        guardrail_config = EXCLUDED.guardrail_config,
        execution = EXCLUDED.execution,
        runtime = EXCLUDED.runtime,
        adapter = EXCLUDED.adapter,
        prepare = EXCLUDED.prepare,
        server = EXCLUDED.server,
        eval = EXCLUDED.eval,
        metric_config = EXCLUDED.metric_config,
        model = EXCLUDED.model,
        keep_worktrees = EXCLUDED.keep_worktrees,
        manifest = EXCLUDED.manifest,
        comparison = EXCLUDED.comparison,
        case_comparisons = EXCLUDED.case_comparisons,
        guardrail_results = EXCLUDED.guardrail_results,
        dataset_snapshot = EXCLUDED.dataset_snapshot,
        started_at = EXCLUDED.started_at,
        completed_at = EXCLUDED.completed_at,
        error_message = EXCLUDED.error_message
    `;

    for (const variant of run.variants) {
      await this.saveVariant(run.id, variant);
    }
  }

  async saveVariant(runId: string, variant: RepositoryExperimentRunVariant): Promise<void> {
    await this.sql`
      INSERT INTO repository_experiment_variants (
        run_id, variant_id, label, git_ref, git_sha, status, result,
        repetition_results, logs, payload, started_at, completed_at, error_message
      ) VALUES (
        ${runId},
        ${variant.variantId},
        ${sqlNull(variant.label)},
        ${sqlNull(variant.gitRef)},
        ${sqlNull(variant.gitSha)},
        ${variant.status},
        ${variant.result ? this.sql.json(toJsonValue(variant.result)) : null},
        ${variant.repetitionResults ? this.sql.json(toJsonValue(variant.repetitionResults)) : null},
        ${this.sql.json(toJsonValue(variant.logs))},
        ${this.sql.json(toJsonValue(variant))},
        ${sqlNull(variant.startedAt)},
        ${sqlNull(variant.completedAt)},
        ${sqlNull(variant.errorMessage)}
      )
      ON CONFLICT (run_id, variant_id) DO UPDATE SET
        label = EXCLUDED.label,
        git_ref = EXCLUDED.git_ref,
        git_sha = EXCLUDED.git_sha,
        status = EXCLUDED.status,
        result = EXCLUDED.result,
        repetition_results = EXCLUDED.repetition_results,
        logs = EXCLUDED.logs,
        payload = EXCLUDED.payload,
        started_at = EXCLUDED.started_at,
        completed_at = EXCLUDED.completed_at,
        error_message = EXCLUDED.error_message
    `;
  }

  async saveVariantResult(
    runId: string,
    variantId: string,
    result: RepositoryExperimentResult,
  ): Promise<void> {
    await this.sql`
      UPDATE repository_experiment_variants
      SET result = ${this.sql.json(toJsonValue(result))}
      WHERE run_id = ${runId} AND variant_id = ${variantId}
    `;
  }

  async saveRepetitionResult(
    runId: string,
    variantId: string,
    repetition: number,
    result: RepositoryExperimentResult,
  ): Promise<void> {
    const [row] = await this.sql<{ repetition_results: RepositoryExperimentResult[] | null }[]>`
      SELECT repetition_results
      FROM repository_experiment_variants
      WHERE run_id = ${runId} AND variant_id = ${variantId}
      LIMIT 1
    `;
    const current = [...(row?.repetition_results ?? [])];
    current[repetition - 1] = result;
    await this.sql`
      UPDATE repository_experiment_variants
      SET repetition_results = ${this.sql.json(toJsonValue(current))}
      WHERE run_id = ${runId} AND variant_id = ${variantId}
    `;
  }

  async saveManifest(runId: string, manifest: RepositoryExperimentRunManifest): Promise<void> {
    await this.sql`
      UPDATE repository_experiment_runs
      SET manifest = ${this.sql.json(toJsonValue(manifest))}
      WHERE id = ${runId}
    `;
  }

  async saveComparison(
    runId: string,
    comparison: RepositoryExperimentComparison,
  ): Promise<void> {
    await this.sql`
      UPDATE repository_experiment_runs
      SET comparison = ${this.sql.json(toJsonValue(comparison))}
      WHERE id = ${runId}
    `;
  }

  async saveCaseComparisons(
    runId: string,
    comparisons: RepositoryExperimentCaseComparison[],
  ): Promise<void> {
    await this.sql`
      UPDATE repository_experiment_runs
      SET case_comparisons = ${this.sql.json(toJsonValue(comparisons))}
      WHERE id = ${runId}
    `;
  }

  async saveGuardrails(
    runId: string,
    guardrails: RepositoryExperimentGuardrailResult[],
  ): Promise<void> {
    await this.sql`
      UPDATE repository_experiment_runs
      SET guardrail_results = ${this.sql.json(toJsonValue(guardrails))}
      WHERE id = ${runId}
    `;
  }

  async saveDatasetSnapshot(runId: string, snapshot: unknown): Promise<string> {
    await this.sql`
      UPDATE repository_experiment_runs
      SET dataset_snapshot = ${this.sql.json(toJsonValue(snapshot))}
      WHERE id = ${runId}
    `;
    return `postgres://repository_experiment_runs/${runId}/dataset_snapshot`;
  }

  async appendLog(
    runId: string,
    variantId: string,
    entry: { time?: string; stream: "stdout" | "stderr" | "system"; message: string },
  ): Promise<void> {
    const line = JSON.stringify({
      ...entry,
      time: entry.time ?? new Date().toISOString(),
    });
    const [row] = await this.sql<{ logs: string[] }[]>`
      SELECT logs FROM repository_experiment_variants
      WHERE run_id = ${runId} AND variant_id = ${variantId}
      LIMIT 1
    `;
    const logs = [...(row?.logs ?? []), line];
    await this.sql`
      UPDATE repository_experiment_variants
      SET logs = ${this.sql.json(toJsonValue(logs))}
      WHERE run_id = ${runId} AND variant_id = ${variantId}
    `;
  }

  async listRuns(
    options: ListRepositoryExperimentRunsOptions = {},
  ): Promise<RepositoryExperimentRun[]> {
    const limit =
      typeof options.limit === "number" &&
      Number.isFinite(options.limit) &&
      options.limit > 0
        ? Math.min(Math.floor(options.limit), 500)
        : 100;
    const offset =
      typeof options.offset === "number" &&
      Number.isFinite(options.offset) &&
      options.offset > 0
        ? Math.floor(options.offset)
        : 0;
    const includeLogs = options.includeLogs === true;
    const repositoryId = options.repositoryId?.trim() || undefined;

    const rows = repositoryId
      ? await this.sql<RunRow[]>`
          SELECT
            id, repository_id, experiment_id, dataset_id, dataset_name, status,
            primary_metric, metrics, guardrails, guardrail_config, execution,
            runtime, adapter, prepare, server, eval, metric_config, model,
            keep_worktrees, manifest, comparison, case_comparisons, guardrail_results,
            NULL AS dataset_snapshot, created_at, started_at, completed_at, error_message
          FROM repository_experiment_runs
          WHERE repository_id = ${repositoryId}
          ORDER BY created_at DESC
          LIMIT ${limit}
          OFFSET ${offset}
        `
      : await this.sql<RunRow[]>`
          SELECT
            id, repository_id, experiment_id, dataset_id, dataset_name, status,
            primary_metric, metrics, guardrails, guardrail_config, execution,
            runtime, adapter, prepare, server, eval, metric_config, model,
            keep_worktrees, manifest, comparison, case_comparisons, guardrail_results,
            NULL AS dataset_snapshot, created_at, started_at, completed_at, error_message
          FROM repository_experiment_runs
          ORDER BY created_at DESC
          LIMIT ${limit}
          OFFSET ${offset}
        `;
    if (rows.length === 0) return [];

    const runIds = rows.map((row) => row.id);
    const variantRows = includeLogs
      ? await this.sql<VariantRow[]>`
          SELECT * FROM repository_experiment_variants
          WHERE run_id = ANY(${runIds})
          ORDER BY run_id ASC, variant_id ASC
        `
      : await this.sql<VariantRow[]>`
          SELECT
            run_id, variant_id, label, git_ref, git_sha, status, result,
            repetition_results, ARRAY[]::text[] AS logs, payload,
            started_at, completed_at, error_message
          FROM repository_experiment_variants
          WHERE run_id = ANY(${runIds})
          ORDER BY run_id ASC, variant_id ASC
        `;

    const variantsByRunId = new Map<string, VariantRow[]>();
    for (const variant of variantRows) {
      const bucket = variantsByRunId.get(variant.run_id);
      if (bucket) bucket.push(variant);
      else variantsByRunId.set(variant.run_id, [variant]);
    }

    return rows.map((row) =>
      this.mapRun(row, variantsByRunId.get(row.id) ?? [], { includeLogs }),
    );
  }

  async getRun(runId: string): Promise<RepositoryExperimentRun | null> {
    return this.loadRun(runId);
  }

  private async loadRun(runId: string): Promise<RepositoryExperimentRun | null> {
    const [row] = await this.sql<RunRow[]>`
      SELECT * FROM repository_experiment_runs WHERE id = ${runId} LIMIT 1
    `;
    if (!row) return null;

    const variantRows = await this.sql<VariantRow[]>`
      SELECT * FROM repository_experiment_variants
      WHERE run_id = ${runId}
      ORDER BY variant_id ASC
    `;

    return this.mapRun(row, variantRows, { includeLogs: true });
  }

  private mapVariants(
    variantRows: VariantRow[],
    options: { includeLogs: boolean },
  ): RepositoryExperimentRunVariant[] {
    return variantRows.map((variant) => {
      const logs = options.includeLogs
        ? (variant.logs ?? variant.payload?.logs ?? [])
        : [];

      if (variant.payload) {
        return {
          ...variant.payload,
          result: variant.result ?? variant.payload.result ?? null,
          repetitionResults:
            variant.repetition_results ?? variant.payload.repetitionResults,
          logs,
        };
      }

      return {
        variantId: variant.variant_id,
        label: variant.label,
        gitRef: variant.git_ref ?? "",
        gitSha: variant.git_sha ?? "",
        agentVersion: "",
        worktreePath: null,
        evalRunId: null,
        serverUrl: null,
        command: null,
        exitCode: null,
        resultPath: null,
        result: variant.result,
        repetitionResults: variant.repetition_results ?? undefined,
        startedAt: variant.started_at?.toISOString() ?? null,
        completedAt: variant.completed_at?.toISOString() ?? null,
        status: variant.status,
        errorMessage: variant.error_message,
        logs,
      };
    });
  }

  private mapRun(
    row: RunRow,
    variantRows: VariantRow[],
    options: { includeLogs: boolean },
  ): RepositoryExperimentRun {
    return {
      id: row.id,
      repositoryId: row.repository_id,
      experimentId: row.experiment_id,
      datasetId: row.dataset_id,
      datasetName: row.dataset_name,
      dataset: {
        name: row.dataset_name,
        snapshot: Boolean(row.dataset_snapshot),
      },
      status: row.status,
      primaryMetric: row.primary_metric,
      metrics: row.metrics ?? [],
      guardrails: row.guardrails ?? [],
      guardrailConfig: row.guardrail_config ?? undefined,
      prepare: row.prepare ?? undefined,
      server: row.server ?? undefined,
      eval: row.eval ?? undefined,
      metricConfig: row.metric_config ?? undefined,
      runtime: row.runtime ?? undefined,
      adapter: row.adapter ?? undefined,
      execution: row.execution,
      manifest: row.manifest,
      datasetSnapshotPath: row.dataset_snapshot
        ? `postgres://repository_experiment_runs/${row.id}/dataset_snapshot`
        : null,
      variants: this.mapVariants(variantRows, options),
      model: row.model,
      keepWorktrees: row.keep_worktrees,
      comparison: row.comparison,
      caseComparisons: row.case_comparisons ?? undefined,
      guardrailResults: row.guardrail_results ?? undefined,
      createdAt: row.created_at.toISOString(),
      startedAt: row.started_at?.toISOString() ?? null,
      completedAt: row.completed_at?.toISOString() ?? null,
      errorMessage: row.error_message,
    };
  }
}

let postgresStore: PostgresRepositoryExperimentRunStore | undefined;

export function configureRepositoryExperimentRunStore(sql: postgres.Sql): void {
  postgresStore = new PostgresRepositoryExperimentRunStore(sql);
}

export function getPostgresRepositoryExperimentRunStore():
  | PostgresRepositoryExperimentRunStore
  | undefined {
  return postgresStore;
}
