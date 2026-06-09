import type {
  EvalConnector,
  EvalConnectorId,
  EvalPipeline,
  EvalPipelineId,
  EvalPipelineRunRecord,
} from "../../domain/nocode-pipeline";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getDataDir, readCollection, writeCollection } from "./json-file-store";

const CONNECTORS_FILE = "eval-connectors.json";
const PIPELINES_FILE = "eval-pipelines.json";
const PIPELINE_RUNS_FILE = "eval-pipeline-runs.json";

function pipelineFilePath(id: string): string {
  return join(getDataDir(), "pipelines", "pipelines", `${safeFileName(id)}.json`);
}

function pipelineRunFilePath(id: string): string {
  return join(getDataDir(), "pipelines", "executions", `${safeFileName(id)}.json`);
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
      // Ignore corrupt individual files; aggregate readers have their own hardening.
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

export class JsonFileNoCodePipelineRepository {
  async saveConnector(connector: EvalConnector): Promise<void> {
    const connectors = await this.listConnectors();
    const index = connectors.findIndex((item) => item.id === connector.id);
    if (index >= 0) {
      connectors[index] = connector;
    } else {
      connectors.push(connector);
    }
    await writeCollection(CONNECTORS_FILE, connectors);
  }

  async listConnectors(projectId?: string): Promise<EvalConnector[]> {
    const connectors = await readCollection<EvalConnector>(CONNECTORS_FILE);
    return connectors
      .map(reviveConnector)
      .filter((connector) => !projectId || connector.projectId === projectId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async findConnectorById(
    id: EvalConnectorId,
  ): Promise<EvalConnector | null> {
    const connectors = await this.listConnectors();
    return connectors.find((connector) => connector.id === id) ?? null;
  }

  async findConnectorByName(name: string): Promise<EvalConnector | null> {
    const connectors = await this.listConnectors();
    return connectors.find((connector) => connector.name === name) ?? null;
  }

  async savePipeline(pipeline: EvalPipeline): Promise<void> {
    await writeJsonFile(pipelineFilePath(pipeline.id), pipeline);
  }

  async listPipelines(projectId?: string): Promise<EvalPipeline[]> {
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
      .filter((pipeline) => !projectId || pipeline.projectId === projectId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async findPipelineById(id: EvalPipelineId): Promise<EvalPipeline | null> {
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

  async savePipelineRun(record: EvalPipelineRunRecord): Promise<void> {
    await writeJsonFile(pipelineRunFilePath(record.runId), record);
  }

  async listPipelineRuns(
    pipelineId?: EvalPipelineId,
  ): Promise<EvalPipelineRunRecord[]> {
    const individualRuns = await readJsonFiles<EvalPipelineRunRecord>(
      join(getDataDir(), "pipelines", "executions"),
    );
    const legacyRuns =
      await readCollection<EvalPipelineRunRecord>(PIPELINE_RUNS_FILE);
    const rows = Array.from(
      new Map(
        [...legacyRuns, ...individualRuns].map((run) => [run.runId, run]),
      ).values(),
    );
    return rows
      .map(revivePipelineRun)
      .filter((row) => !pipelineId || row.pipelineId === pipelineId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
}
