import { v4 as uuidv4 } from "uuid";
import type {
  MetricRecalculationRun,
  MetricRecalculationScope,
  MetricRecalculationStatus,
  MetricScoreComparison,
} from "../../domain/metric-recalculation";
import { readCollection, updateCollection } from "./json-file-store";
import { toJsonValue, sqlNull } from "./postgres-helpers";
import type postgres from "postgres";

const RUNS_FILE = "metric-recalculation-runs.json";

type RunRow = {
  id: string;
  project_id: string;
  metric_id: string;
  metric_name: string;
  version_id: string;
  previous_version_id: string | null;
  scope: MetricRecalculationScope;
  status: MetricRecalculationStatus;
  total_entities: number;
  completed_entities: number;
  failed_entities: number;
  comparisons: MetricScoreComparison[];
  error: string | null;
  created_by: string;
  created_at: Date;
  completed_at: Date | null;
};

function rowToRun(row: RunRow): MetricRecalculationRun {
  return {
    id: row.id,
    projectId: row.project_id,
    metricId: row.metric_id,
    metricName: row.metric_name,
    versionId: row.version_id,
    previousVersionId: row.previous_version_id,
    scope: row.scope,
    status: row.status,
    totalEntities: row.total_entities,
    completedEntities: row.completed_entities,
    failedEntities: row.failed_entities,
    comparisons: row.comparisons ?? [],
    error: row.error,
    createdBy: row.created_by,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
  };
}

export class MetricRecalculationStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async create(params: {
    projectId: string;
    metricId: string;
    metricName: string;
    versionId: string;
    previousVersionId?: string | null;
    scope: MetricRecalculationScope;
    totalEntities: number;
    createdBy: string;
  }): Promise<MetricRecalculationRun> {
    const run: MetricRecalculationRun = {
      id: uuidv4(),
      projectId: params.projectId,
      metricId: params.metricId,
      metricName: params.metricName,
      versionId: params.versionId,
      previousVersionId: params.previousVersionId ?? null,
      scope: params.scope,
      status: "pending",
      totalEntities: params.totalEntities,
      completedEntities: 0,
      failedEntities: 0,
      comparisons: [],
      createdBy: params.createdBy,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };

    if (!this.sql) {
      await updateCollection<MetricRecalculationRun>(RUNS_FILE, (rows) => [...rows, run]);
      return run;
    }

    await this.sql`
      INSERT INTO metric_recalculation_runs (
        id, project_id, metric_id, metric_name, version_id, previous_version_id,
        scope, status, total_entities, completed_entities, failed_entities,
        comparisons, error, created_by, created_at, completed_at
      ) VALUES (
        ${run.id},
        ${run.projectId},
        ${run.metricId},
        ${run.metricName},
        ${run.versionId},
        ${sqlNull(run.previousVersionId)},
        ${run.scope},
        ${run.status},
        ${run.totalEntities},
        ${run.completedEntities},
        ${run.failedEntities},
        ${this.sql.json(toJsonValue(run.comparisons))},
        NULL,
        ${run.createdBy},
        ${run.createdAt},
        NULL
      )
    `;
    return run;
  }

  async update(run: MetricRecalculationRun): Promise<MetricRecalculationRun> {
    if (!this.sql) {
      await updateCollection<MetricRecalculationRun>(RUNS_FILE, (rows) =>
        rows.map((row) => (row.id === run.id ? run : row)),
      );
      return run;
    }

    await this.sql`
      UPDATE metric_recalculation_runs
      SET
        status = ${run.status},
        completed_entities = ${run.completedEntities},
        failed_entities = ${run.failedEntities},
        comparisons = ${this.sql.json(toJsonValue(run.comparisons))},
        error = ${sqlNull(run.error ?? null)},
        completed_at = ${sqlNull(run.completedAt ?? null)}
      WHERE id = ${run.id}
    `;
    return run;
  }

  async get(id: string): Promise<MetricRecalculationRun | null> {
    if (!this.sql) {
      return (await readCollection<MetricRecalculationRun>(RUNS_FILE)).find(
        (row) => row.id === id,
      ) ?? null;
    }

    const [row] = await this.sql<RunRow[]>`
      SELECT * FROM metric_recalculation_runs WHERE id = ${id} LIMIT 1
    `;
    return row ? rowToRun(row) : null;
  }

  async list(params: {
    projectId: string;
    metricName?: string;
    limit?: number;
  }): Promise<MetricRecalculationRun[]> {
    const limit = params.limit ?? 20;
    if (!this.sql) {
      return (await readCollection<MetricRecalculationRun>(RUNS_FILE))
        .filter(
          (row) =>
            row.projectId === params.projectId &&
            (!params.metricName || row.metricName === params.metricName),
        )
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, limit);
    }

    const rows = params.metricName
      ? await this.sql<RunRow[]>`
          SELECT *
          FROM metric_recalculation_runs
          WHERE project_id = ${params.projectId}
            AND metric_name = ${params.metricName}
          ORDER BY created_at DESC
          LIMIT ${limit}
        `
      : await this.sql<RunRow[]>`
          SELECT *
          FROM metric_recalculation_runs
          WHERE project_id = ${params.projectId}
          ORDER BY created_at DESC
          LIMIT ${limit}
        `;
    return rows.map(rowToRun);
  }
}
