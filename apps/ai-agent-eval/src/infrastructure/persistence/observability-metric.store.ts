import type postgres from "postgres";
import { readCollection, updateCollection } from "./json-file-store";

const RESULTS_FILE = "observability-metric-results.json";

export type ObservabilityLevel = "span" | "trace" | "session";

export type ObservabilityMetricPayload = {
  metric: string;
  category?: string;
  score: number;
  passed: boolean;
  value?: number | string | boolean;
  unit?: string;
  kind?: string;
  detail?: string;
  labels?: Record<string, string>;
  details?: Record<string, unknown>;
};

export type SavedObservabilityMetricResult = {
  projectId: string;
  level: ObservabilityLevel;
  entityId: string;
  metrics: ObservabilityMetricPayload[];
  updatedAt: string;
};

function mergeMetrics(
  current: ReadonlyArray<ObservabilityMetricPayload>,
  incoming: ReadonlyArray<ObservabilityMetricPayload>,
): ObservabilityMetricPayload[] {
  const byName = new Map(current.map((metric) => [metric.metric, metric]));
  for (const metric of incoming) byName.set(metric.metric, metric);
  return Array.from(byName.values());
}

export class ObservabilityMetricStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async saveResults(params: {
    projectId: string;
    level: ObservabilityLevel;
    results: ReadonlyArray<{ id: string; metrics: ObservabilityMetricPayload[] }>;
  }): Promise<void> {
    if (params.results.length === 0) return;

    if (!this.sql) {
      const now = new Date().toISOString();
      await updateCollection<SavedObservabilityMetricResult>(
        RESULTS_FILE,
        (rows) => {
          const byKey = new Map(
            rows.map((row) => [
              `${row.projectId}\u0000${row.level}\u0000${row.entityId}`,
              row,
            ]),
          );
          for (const result of params.results) {
            const key = `${params.projectId}\u0000${params.level}\u0000${result.id}`;
            const current = byKey.get(key);
            byKey.set(key, {
              projectId: params.projectId,
              level: params.level,
              entityId: result.id,
              metrics: mergeMetrics(current?.metrics ?? [], result.metrics),
              updatedAt: now,
            });
          }
          return Array.from(byKey.values());
        },
      );
      return;
    }

    for (const result of params.results) {
      const existing = await this.sql<
        { metrics: ObservabilityMetricPayload[] }[]
      >`
        SELECT metrics
        FROM observability_metric_results
        WHERE project_id = ${params.projectId}
          AND level = ${params.level}
          AND entity_id = ${result.id}
        LIMIT 1
      `;
      const metrics = mergeMetrics(existing[0]?.metrics ?? [], result.metrics);
      await this.sql`
        INSERT INTO observability_metric_results (
          project_id, level, entity_id, metrics, updated_at
        )
        VALUES (
          ${params.projectId},
          ${params.level},
          ${result.id},
          ${this.sql.json(metrics as unknown as postgres.JSONValue)},
          now()
        )
        ON CONFLICT (project_id, level, entity_id)
        DO UPDATE SET metrics = EXCLUDED.metrics, updated_at = EXCLUDED.updated_at
      `;
    }
  }

  async listResults(
    projectId: string,
    level: ObservabilityLevel,
  ): Promise<SavedObservabilityMetricResult[]> {
    if (!this.sql) {
      return (await readCollection<SavedObservabilityMetricResult>(RESULTS_FILE))
        .filter((row) => row.projectId === projectId && row.level === level)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    }

    const rows = await this.sql<
      Array<{
        project_id: string;
        level: ObservabilityLevel;
        entity_id: string;
        metrics: ObservabilityMetricPayload[];
        updated_at: Date | string;
      }>
    >`
      SELECT project_id, level, entity_id, metrics, updated_at
      FROM observability_metric_results
      WHERE project_id = ${projectId} AND level = ${level}
      ORDER BY updated_at DESC
    `;
    return rows.map((row) => ({
      projectId: row.project_id,
      level: row.level,
      entityId: row.entity_id,
      metrics: row.metrics,
      updatedAt:
        row.updated_at instanceof Date
          ? row.updated_at.toISOString()
          : String(row.updated_at),
    }));
  }
}
