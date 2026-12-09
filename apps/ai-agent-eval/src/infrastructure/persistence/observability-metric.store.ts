import type postgres from "postgres";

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
  constructor(private readonly sql: postgres.Sql) {}

  async saveResults(params: {
    projectId: string;
    level: ObservabilityLevel;
    results: ReadonlyArray<{ id: string; metrics: ObservabilityMetricPayload[] }>;
  }): Promise<void> {
    if (params.results.length === 0) return;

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

  async getResultsForEntity(params: {
    projectId: string;
    level: ObservabilityLevel;
    entityId: string;
  }): Promise<SavedObservabilityMetricResult | null> {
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
      WHERE project_id = ${params.projectId}
        AND level = ${params.level}
        AND entity_id = ${params.entityId}
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      projectId: row.project_id,
      level: row.level,
      entityId: row.entity_id,
      metrics: row.metrics,
      updatedAt:
        row.updated_at instanceof Date
          ? row.updated_at.toISOString()
          : String(row.updated_at),
    };
  }
}
