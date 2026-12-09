import type {
  EvalConnector,
  EvalConnectorId,
  EvalPipeline,
  EvalPipelineId,
  EvalPipelineNodeExecution,
  EvalPipelineRunRecord,
} from "../../domain/nocode-pipeline";
import { toJsonValue } from "./postgres-helpers";
import {
  expandProjectIdsForQuery,
  matchesProjectFilter,
} from "./project-id-aliases";
import type postgres from "postgres";

function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function reviveConnector(row: EvalConnector): EvalConnector {
  return {
    ...row,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  };
}

function revivePipeline(row: EvalPipeline): EvalPipeline {
  return {
    ...row,
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  };
}

function revivePipelineRun(row: EvalPipelineRunRecord): EvalPipelineRunRecord {
  return {
    ...row,
    pipelineSnapshot: row.pipelineSnapshot
      ? revivePipeline(row.pipelineSnapshot)
      : undefined,
    nodeExecutions: row.nodeExecutions?.map((execution) => ({
      ...execution,
      recordedAt: toDate(execution.recordedAt),
    })),
    createdAt: toDate(row.createdAt),
  };
}

function matchesOptionalProjectFilter(
  rowProjectId: string,
  projectId?: string,
): boolean {
  if (!projectId) return true;
  if (matchesProjectFilter(rowProjectId, projectId)) return true;

  const normalizedRowProjectId = rowProjectId.trim().toLowerCase();
  return expandProjectIdsForQuery(projectId).some(
    (expandedProjectId) =>
      expandedProjectId.trim().toLowerCase() === normalizedRowProjectId,
  );
}

// Gate for AuthService.listAccessibleProjectIds' result: undefined means the
// caller didn't pass a restriction at all (internal/system callers, e.g.
// findConnectorByName below — never end-user-facing listing); null means the
// caller's identity is unrestricted (site admin, unrestricted API key).
// Only a concrete array actually restricts anything. Every candidate id is
// checked with the same alias-aware matching as matchesOptionalProjectFilter
// so this can't be stricter (or looser) than the single-projectId filter.
function matchesAccessibleProjects(
  rowProjectId: string,
  accessibleProjectIds?: string[] | null,
): boolean {
  if (accessibleProjectIds == null) return true;
  return accessibleProjectIds.some((id) => matchesOptionalProjectFilter(rowProjectId, id));
}

function reviveNodeExecutions(
  value: EvalPipelineNodeExecution[] | null | undefined,
): EvalPipelineNodeExecution[] | undefined {
  return value?.map((execution) => ({
    ...execution,
    recordedAt: toDate(execution.recordedAt),
  }));
}

export class NoCodePipelineRepository {
  constructor(private readonly sql: postgres.Sql) {}

  async saveConnector(connector: EvalConnector): Promise<void> {
    await this.sql`
      INSERT INTO eval_connectors (id, project_id, name, type, config, created_at, updated_at)
      VALUES (
        ${connector.id},
        ${connector.projectId},
        ${connector.name},
        ${connector.type},
        ${this.sql.json(toJsonValue(connector.config))},
        ${connector.createdAt.toISOString()},
        ${connector.updatedAt.toISOString()}
      )
      ON CONFLICT (id) DO UPDATE SET
        project_id = EXCLUDED.project_id,
        name = EXCLUDED.name,
        type = EXCLUDED.type,
        config = EXCLUDED.config,
        updated_at = EXCLUDED.updated_at
    `;
  }

  async listConnectors(
    projectId?: string,
    accessibleProjectIds?: string[] | null,
  ): Promise<EvalConnector[]> {
    const rows = await this.sql<
      {
        id: string;
        project_id: string;
        name: string;
        type: EvalConnector["type"];
        config: EvalConnector["config"];
        created_at: Date;
        updated_at: Date;
      }[]
    >`
      SELECT * FROM eval_connectors
      ORDER BY updated_at DESC
    `;

    return rows.map((row) =>
      reviveConnector({
        id: row.id as EvalConnectorId,
        projectId: row.project_id,
        name: row.name,
        type: row.type,
        config: row.config,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    ).filter((connector) =>
      matchesOptionalProjectFilter(connector.projectId, projectId) &&
      matchesAccessibleProjects(connector.projectId, accessibleProjectIds),
    );
  }

  async findConnectorById(id: EvalConnectorId): Promise<EvalConnector | null> {
    const [row] = await this.sql<
      {
        id: string;
        project_id: string;
        name: string;
        type: EvalConnector["type"];
        config: EvalConnector["config"];
        created_at: Date;
        updated_at: Date;
      }[]
    >`SELECT * FROM eval_connectors WHERE id = ${id} LIMIT 1`;

    return row
      ? reviveConnector({
          id: row.id as EvalConnectorId,
          projectId: row.project_id,
          name: row.name,
          type: row.type,
          config: row.config,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })
      : null;
  }

  async findConnectorByName(name: string): Promise<EvalConnector | null> {
    const connectors = await this.listConnectors();
    return connectors.find((connector) => connector.name === name) ?? null;
  }

  async savePipeline(pipeline: EvalPipeline): Promise<void> {
    await this.sql`
      INSERT INTO eval_pipelines (
        id, project_id, name, description, nodes, edges, created_at, updated_at
      ) VALUES (
        ${pipeline.id},
        ${pipeline.projectId},
        ${pipeline.name},
        ${pipeline.description},
        ${this.sql.json(toJsonValue(pipeline.nodes))},
        ${this.sql.json(toJsonValue(pipeline.edges))},
        ${pipeline.createdAt.toISOString()},
        ${pipeline.updatedAt.toISOString()}
      )
      ON CONFLICT (id) DO UPDATE SET
        project_id = EXCLUDED.project_id,
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        nodes = EXCLUDED.nodes,
        edges = EXCLUDED.edges,
        updated_at = EXCLUDED.updated_at
    `;
  }

  async listPipelines(
    projectId?: string,
    accessibleProjectIds?: string[] | null,
  ): Promise<EvalPipeline[]> {
    const rows = await this.sql<
      {
        id: string;
        project_id: string;
        name: string;
        description: string;
        nodes: EvalPipeline["nodes"];
        edges: EvalPipeline["edges"];
        created_at: Date;
        updated_at: Date;
      }[]
    >`
      SELECT * FROM eval_pipelines
      ORDER BY updated_at DESC
    `;

    return rows.map((row) =>
      revivePipeline({
        id: row.id as EvalPipelineId,
        projectId: row.project_id,
        name: row.name,
        description: row.description,
        nodes: row.nodes,
        edges: row.edges,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    ).filter((pipeline) =>
      matchesOptionalProjectFilter(pipeline.projectId, projectId) &&
      matchesAccessibleProjects(pipeline.projectId, accessibleProjectIds),
    );
  }

  async findPipelineById(id: EvalPipelineId): Promise<EvalPipeline | null> {
    const [row] = await this.sql<
      {
        id: string;
        project_id: string;
        name: string;
        description: string;
        nodes: EvalPipeline["nodes"];
        edges: EvalPipeline["edges"];
        created_at: Date;
        updated_at: Date;
      }[]
    >`SELECT * FROM eval_pipelines WHERE id = ${id} LIMIT 1`;

    return row
      ? revivePipeline({
          id: row.id as EvalPipelineId,
          projectId: row.project_id,
          name: row.name,
          description: row.description,
          nodes: row.nodes,
          edges: row.edges,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })
      : null;
  }

  async savePipelineRun(record: EvalPipelineRunRecord): Promise<void> {
    await this.sql`
      INSERT INTO eval_pipeline_runs (
        run_id, pipeline_id, connector_id, dataset_id, project_id, status,
        total, passed, failed, avg_score, pipeline_snapshot, node_executions, created_at
      ) VALUES (
        ${record.runId},
        ${record.pipelineId},
        ${record.connectorId},
        ${record.datasetId},
        ${record.projectId},
        ${record.status ?? null},
        ${record.total ?? null},
        ${record.passed ?? null},
        ${record.failed ?? null},
        ${record.avgScore ?? null},
        ${record.pipelineSnapshot ? this.sql.json(toJsonValue(record.pipelineSnapshot)) : null},
        ${this.sql.json(toJsonValue(record.nodeExecutions ?? []))},
        ${record.createdAt.toISOString()}
      )
      ON CONFLICT (run_id) DO UPDATE SET
        pipeline_id = EXCLUDED.pipeline_id,
        connector_id = EXCLUDED.connector_id,
        dataset_id = EXCLUDED.dataset_id,
        project_id = EXCLUDED.project_id,
        status = EXCLUDED.status,
        total = EXCLUDED.total,
        passed = EXCLUDED.passed,
        failed = EXCLUDED.failed,
        avg_score = EXCLUDED.avg_score,
        pipeline_snapshot = EXCLUDED.pipeline_snapshot,
        node_executions = EXCLUDED.node_executions,
        created_at = EXCLUDED.created_at
    `;
  }

  async findPipelineRunById(runId: string): Promise<EvalPipelineRunRecord | null> {
    const [row] = await this.sql<
      {
        run_id: string;
        pipeline_id: EvalPipelineId;
        connector_id: EvalConnectorId;
        dataset_id: string;
        project_id: string;
        status: EvalPipelineRunRecord["status"] | null;
        total: number | null;
        passed: number | null;
        failed: number | null;
        avg_score: number | null;
        pipeline_snapshot: EvalPipeline | null;
        node_executions: EvalPipelineNodeExecution[] | null;
        created_at: Date;
      }[]
    >`SELECT * FROM eval_pipeline_runs WHERE run_id = ${runId} LIMIT 1`;

    if (!row) return null;

    return revivePipelineRun({
      runId: row.run_id,
      pipelineId: row.pipeline_id,
      connectorId: row.connector_id,
      datasetId: row.dataset_id,
      projectId: row.project_id,
      status: row.status ?? undefined,
      total: row.total ?? undefined,
      passed: row.passed ?? undefined,
      failed: row.failed ?? undefined,
      avgScore: row.avg_score ?? undefined,
      pipelineSnapshot: row.pipeline_snapshot ?? undefined,
      nodeExecutions: reviveNodeExecutions(row.node_executions ?? undefined),
      createdAt: row.created_at,
    });
  }

  async listPipelineRuns(
    pipelineId?: EvalPipelineId,
  ): Promise<EvalPipelineRunRecord[]> {
    const rows = pipelineId
      ? await this.sql<
          {
            run_id: string;
            pipeline_id: EvalPipelineId;
            connector_id: EvalConnectorId;
            dataset_id: string;
            project_id: string;
            status: EvalPipelineRunRecord["status"] | null;
            total: number | null;
            passed: number | null;
            failed: number | null;
            avg_score: number | null;
            created_at: Date;
          }[]
        >`
          SELECT run_id, pipeline_id, connector_id, dataset_id, project_id,
                 status, total, passed, failed, avg_score, created_at
          FROM eval_pipeline_runs
          WHERE pipeline_id = ${pipelineId}
          ORDER BY created_at DESC
        `
      : await this.sql<
          {
            run_id: string;
            pipeline_id: EvalPipelineId;
            connector_id: EvalConnectorId;
            dataset_id: string;
            project_id: string;
            status: EvalPipelineRunRecord["status"] | null;
            total: number | null;
            passed: number | null;
            failed: number | null;
            avg_score: number | null;
            created_at: Date;
          }[]
        >`
          SELECT run_id, pipeline_id, connector_id, dataset_id, project_id,
                 status, total, passed, failed, avg_score, created_at
          FROM eval_pipeline_runs
          ORDER BY created_at DESC
        `;

    return rows.map((row) =>
      revivePipelineRun({
        runId: row.run_id,
        pipelineId: row.pipeline_id,
        connectorId: row.connector_id,
        datasetId: row.dataset_id,
        projectId: row.project_id,
        status: row.status ?? undefined,
        total: row.total ?? undefined,
        passed: row.passed ?? undefined,
        failed: row.failed ?? undefined,
        avgScore: row.avg_score ?? undefined,
        createdAt: row.created_at,
      }),
    );
  }

  /** One round-trip for overview: runs for many pipelines, newest first. */
  async listPipelineRunsForPipelineIds(
    pipelineIds: EvalPipelineId[],
  ): Promise<EvalPipelineRunRecord[]> {
    if (pipelineIds.length === 0) return [];
    const rows = await this.sql<
      {
        run_id: string;
        pipeline_id: EvalPipelineId;
        connector_id: EvalConnectorId;
        dataset_id: string;
        project_id: string;
        status: EvalPipelineRunRecord["status"] | null;
        total: number | null;
        passed: number | null;
        failed: number | null;
        avg_score: number | null;
        created_at: Date;
      }[]
    >`
      SELECT run_id, pipeline_id, connector_id, dataset_id, project_id,
             status, total, passed, failed, avg_score, created_at
      FROM eval_pipeline_runs
      WHERE pipeline_id = ANY(${pipelineIds})
      ORDER BY created_at DESC
    `;

    return rows.map((row) =>
      revivePipelineRun({
        runId: row.run_id,
        pipelineId: row.pipeline_id,
        connectorId: row.connector_id,
        datasetId: row.dataset_id,
        projectId: row.project_id,
        status: row.status ?? undefined,
        total: row.total ?? undefined,
        passed: row.passed ?? undefined,
        failed: row.failed ?? undefined,
        avgScore: row.avg_score ?? undefined,
        createdAt: row.created_at,
      }),
    );
  }
}
