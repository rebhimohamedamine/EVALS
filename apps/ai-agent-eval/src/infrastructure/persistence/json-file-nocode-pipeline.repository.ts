import type {
  EvalConnector,
  EvalConnectorId,
  EvalPipeline,
  EvalPipelineId,
  EvalPipelineRunRecord,
} from "../../domain/nocode-pipeline";
import { readCollection, writeCollection } from "./json-file-store";

const CONNECTORS_FILE = "eval-connectors.json";
const PIPELINES_FILE = "eval-pipelines.json";
const PIPELINE_RUNS_FILE = "eval-pipeline-runs.json";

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

  async savePipeline(pipeline: EvalPipeline): Promise<void> {
    const pipelines = await this.listPipelines();
    const index = pipelines.findIndex((item) => item.id === pipeline.id);
    if (index >= 0) {
      pipelines[index] = pipeline;
    } else {
      pipelines.push(pipeline);
    }
    await writeCollection(PIPELINES_FILE, pipelines);
  }

  async listPipelines(projectId?: string): Promise<EvalPipeline[]> {
    const pipelines = await readCollection<EvalPipeline>(PIPELINES_FILE);
    return pipelines
      .map(revivePipeline)
      .filter((pipeline) => !projectId || pipeline.projectId === projectId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async findPipelineById(id: EvalPipelineId): Promise<EvalPipeline | null> {
    const pipelines = await this.listPipelines();
    return pipelines.find((pipeline) => pipeline.id === id) ?? null;
  }

  async savePipelineRun(record: EvalPipelineRunRecord): Promise<void> {
    const records = await readCollection<EvalPipelineRunRecord>(
      PIPELINE_RUNS_FILE,
    );
    records.push(record);
    await writeCollection(PIPELINE_RUNS_FILE, records);
  }

  async listPipelineRuns(
    pipelineId?: EvalPipelineId,
  ): Promise<EvalPipelineRunRecord[]> {
    const rows = await readCollection<EvalPipelineRunRecord>(PIPELINE_RUNS_FILE);
    return rows
      .map(revivePipelineRun)
      .filter((row) => !pipelineId || row.pipelineId === pipelineId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
}
