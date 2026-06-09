import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type {
  Dataset,
  DatasetId,
  DatasetExample,
  DatasetExampleId,
} from "../../domain/evaluation";
import { readCollection, writeCollection } from "./json-file-store";

const DATASETS_FILE = "datasets.json";
const EXAMPLES_FILE = "examples.json";

// ─── Date revival ─────────────────────────────────────────────────────────────

function reviveDataset(raw: Dataset): Dataset {
  return {
    ...raw,
    projectId: (raw as Dataset & { projectId?: string }).projectId ?? "default",
    sourceType: (raw as Dataset & { sourceType?: Dataset["sourceType"] }).sourceType ?? "manual",
    sourceMetadata: (raw as Dataset & { sourceMetadata?: Record<string, unknown> }).sourceMetadata ?? {},
    currentVersionId: (raw as Dataset & { currentVersionId?: string | null }).currentVersionId ?? null,
    createdAt: new Date(raw.createdAt as unknown as string),
    updatedAt: new Date(raw.updatedAt as unknown as string),
  };
}

function reviveExample(raw: DatasetExample): DatasetExample {
  return {
    ...raw,
    versionId: (raw as DatasetExample & { versionId?: string | null }).versionId ?? null,
    output: (raw as DatasetExample & { output?: unknown | null }).output ?? null,
    createdAt: new Date(raw.createdAt as unknown as string),
  };
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class JsonFileDatasetRepository implements DatasetRepository {
  async saveDataset(dataset: Dataset): Promise<void> {
    const all = await this.loadDatasets();
    const idx = all.findIndex((d) => d.id === dataset.id);
    if (idx >= 0) {
      all[idx] = dataset;
    } else {
      all.push(dataset);
    }
    await writeCollection(DATASETS_FILE, all);
  }

  async findDatasetById(id: DatasetId): Promise<Dataset | null> {
    const all = await this.loadDatasets();
    return all.find((d) => d.id === id) ?? null;
  }

  async listDatasets(projectId?: string): Promise<Dataset[]> {
    const all = await this.loadDatasets();
    const ordered = all.sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1));
    if (!projectId) return ordered;
    return ordered.filter((d) => d.projectId === projectId);
  }

  async listExampleCounts(): Promise<Map<DatasetId, number>> {
    const counts = new Map<DatasetId, number>();
    for (const example of await this.loadExamples()) {
      counts.set(example.datasetId, (counts.get(example.datasetId) ?? 0) + 1);
    }
    return counts;
  }

  async saveExamples(examples: DatasetExample[]): Promise<void> {
    const all = await this.loadExamples();
    for (const ex of examples) {
      const idx = all.findIndex((e) => e.id === ex.id);
      if (idx >= 0) {
        all[idx] = ex;
      } else {
        all.push(ex);
      }
    }
    await writeCollection(EXAMPLES_FILE, all);
  }

  async listExamples(datasetId: DatasetId): Promise<DatasetExample[]> {
    const all = await this.loadExamples();
    return all.filter((e) => e.datasetId === datasetId);
  }

  async findExampleById(id: DatasetExampleId): Promise<DatasetExample | null> {
    const all = await this.loadExamples();
    return all.find((e) => e.id === id) ?? null;
  }

  private async loadDatasets(): Promise<Dataset[]> {
    const raw = await readCollection<Dataset>(DATASETS_FILE);
    return raw.map(reviveDataset);
  }

  private async loadExamples(): Promise<DatasetExample[]> {
    const raw = await readCollection<DatasetExample>(EXAMPLES_FILE);
    return raw.map(reviveExample);
  }
}
