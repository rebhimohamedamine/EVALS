import type {
  EvalConnector,
  EvalConnectorId,
  EvalPipeline,
  EvalPipelineId,
  EvalPipelineNodeExecution,
  EvalPipelineRunRecord,
} from "../../domain/nocode-pipeline";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getDataDir, readCollection, writeCollection } from "./json-file-store";
import { toJsonValue } from "./postgres-helpers";
import {
  expandProjectIdsForQuery,
  matchesProjectFilter,
} from "./project-id-aliases";
import type postgres from "postgres";

const CONNECTORS_FILE = "eval-connectors.json";
const PIPELINES_FILE = "eval-pipelines.json";
const PIPELINE_RUNS_FILE = "eval-pipeline-runs.json";

function pipelineFilePath(id: string): string {
  return join(getDataDir(), "pipelines", "pipelines", `${safeFileName(id)}.json`);
}

function pipelineRunFilePath(id: string): string {
  return join(getDataDir(), "pipelines", "executions", `${safeFileName(id)}.json`);
}

function pipelineRunSummaryFilePath(id: string): string {
  return join(
    getDataDir(),
    "pipelines",
    "execution-summaries",
    `${safeFileName(id)}.json`,
  );
}

function safeFileName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

async function readJsonFiles<T>(dir: string): Promise<T[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const rows: T[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const raw = await readFile(join(dir, entry.name), "utf8");
      rows.push(JSON.parse(raw) as T);
    } catch {
      // Ignore corrupt individual files.
    }
  }
  return rows;
}

async function writeJsonFile<T>(filePath: string, value: T): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
}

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

function pipelineRunSummary(row: EvalPipelineRunRecord): EvalPipelineRunRecord {
  return {
    pipelineId: row.pipelineId,
    runId: row.runId,
    connectorId: row.connectorId,
    datasetId: row.datasetId,
    projectId: row.projectId,
    status: row.status,
    total: row.total,
    passed: row.passed,
    failed: row.failed,
    avgScore: row.avgScore,
    createdAt: toDate(row.createdAt),
  };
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
  constructor(private readonly sql?: postgres.Sql) {}

  async saveConnector(connector: EvalConnector): Promise<void> {
    if (!this.sql) {
      const connectors = await this.listConnectors();
      const index = connectors.findIndex((item) => item.id === connector.id);
      if (index >= 0) connectors[index] = connector;
      else connectors.push(connector);
      await writeCollection(CONNECTORS_FILE, connectors);
      return;
    }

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

  async listConnectors(projectId?: string): Promise<EvalConnector[]> {
    if (!this.sql) {
      const connectors = await readCollection<EvalConnector>(CONNECTORS_FILE);
      return connectors
        .map(reviveConnector)
        .filter((connector) =>
          matchesOptionalProjectFilter(connector.projectId, projectId),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    }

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
      matchesOptionalProjectFilter(connector.projectId, projectId),
    );
  }

  async findConnectorById(id: EvalConnectorId): Promise<EvalConnector | null> {
    if (!this.sql) {
      const connectors = await this.listConnectors();
      return connectors.find((connector) => connector.id === id) ?? null;
    }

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
    if (!this.sql) {
      await writeJsonFile(pipelineFilePath(pipeline.id), pipeline);
      return;
    }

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

  async listPipelines(projectId?: string): Promise<EvalPipeline[]> {
    if (!this.sql) {
      const individualPipelines = await readJsonFiles<EvalPipeline>(
        join(getDataDir(), "pipelines", "pipelines"),
      );
      const legacyPipelines = await readCollection<EvalPipeline>(PIPELINES_FILE);
      const pipelines = Array.from(
        new Map(
          [...legacyPipelines, ...individualPipelines].map((pipeline) => [
            pipeline.id,
            pipeline,
          ]),
        ).values(),
      );
      return pipelines
        .map(revivePipeline)
        .filter((pipeline) =>
          matchesOptionalProjectFilter(pipeline.projectId, projectId),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    }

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
      matchesOptionalProjectFilter(pipeline.projectId, projectId),
    );
  }

  async findPipelineById(id: EvalPipelineId): Promise<EvalPipeline | null> {
    if (!this.sql) {
      const filePath = pipelineFilePath(id);
      if (existsSync(filePath)) {
        try {
          return revivePipeline(
            JSON.parse(await readFile(filePath, "utf8")) as EvalPipeline,
          );
        } catch {
          return null;
        }
      }
      const pipelines = await readCollection<EvalPipeline>(PIPELINES_FILE);
      return pipelines.map(revivePipeline).find((pipeline) => pipeline.id === id) ?? null;
    }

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
    if (!this.sql) {
      await Promise.all([
        writeJsonFile(pipelineRunFilePath(record.runId), record),
        writeJsonFile(pipelineRunSummaryFilePath(record.runId), pipelineRunSummary(record)),
      ]);
      return;
    }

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
    if (!this.sql) {
      const filePath = pipelineRunFilePath(runId);
      if (existsSync(filePath)) {
        try {
          return revivePipelineRun(
            JSON.parse(await readFile(filePath, "utf8")) as EvalPipelineRunRecord,
          );
        } catch {
          return null;
        }
      }
      const legacyRuns = await readCollection<EvalPipelineRunRecord>(PIPELINE_RUNS_FILE);
      const row = legacyRuns.find((run) => run.runId === runId);
      return row ? revivePipelineRun(row) : null;
    }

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
    if (!this.sql) {
      const executionsDir = join(getDataDir(), "pipelines", "executions");
      const individualRuns: EvalPipelineRunRecord[] = [];
      if (existsSync(executionsDir)) {
        const entries = await readdir(executionsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
          const runId = entry.name.slice(0, -".json".length);
          const summaryPath = pipelineRunSummaryFilePath(runId);
          try {
            let summary: EvalPipelineRunRecord;
            if (existsSync(summaryPath)) {
              summary = JSON.parse(
                await readFile(summaryPath, "utf8"),
              ) as EvalPipelineRunRecord;
            } else {
              const fullRun = JSON.parse(
                await readFile(join(executionsDir, entry.name), "utf8"),
              ) as EvalPipelineRunRecord;
              summary = pipelineRunSummary(fullRun);
              await writeJsonFile(summaryPath, summary);
            }
            individualRuns.push(summary);
          } catch {
            // Ignore corrupt execution files.
          }
        }
      }
      const legacyRuns = await readCollection<EvalPipelineRunRecord>(PIPELINE_RUNS_FILE);
      const rows = Array.from(
        new Map(
          [...legacyRuns.map(pipelineRunSummary), ...individualRuns].map((run) => [
            run.runId,
            run,
          ]),
        ).values(),
      );
      return rows
        .map(revivePipelineRun)
        .filter((row) => !pipelineId || row.pipelineId === pipelineId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }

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
}

/** @deprecated Use NoCodePipelineRepository */
export const JsonFileNoCodePipelineRepository = NoCodePipelineRepository;
