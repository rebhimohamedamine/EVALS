import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type {
  Dataset,
  DatasetId,
  DatasetExample,
  DatasetExampleId,
} from "../../domain/evaluation";
import type { DatasetVersionRecord } from "../../domain/dataset-version-record";

export class InMemoryDatasetRepository implements DatasetRepository {
  private readonly datasets = new Map<string, Dataset>();
  private readonly examples = new Map<string, DatasetExample>();
  private readonly versions = new Map<string, DatasetVersionRecord>();

  async saveDataset(dataset: Dataset): Promise<void> {
    this.datasets.set(dataset.id, dataset);
  }

  async findDatasetById(id: DatasetId): Promise<Dataset | null> {
    return this.datasets.get(id) ?? null;
  }

  async listDatasets(projectId?: string, accessibleProjectIds?: string[] | null): Promise<Dataset[]> {
    const all = Array.from(this.datasets.values()).sort((a, b) =>
      a.createdAt > b.createdAt ? -1 : 1,
    );
    if (projectId) return all.filter((d) => d.projectId === projectId);
    if (accessibleProjectIds) {
      const allowed = new Set(accessibleProjectIds);
      return all.filter((d) => allowed.has(d.projectId));
    }
    return all;
  }

  async listExampleCounts(
    datasetIds?: DatasetId[],
  ): Promise<Map<DatasetId, number>> {
    const counts = new Map<DatasetId, number>();
    const allow =
      datasetIds && datasetIds.length > 0 ? new Set(datasetIds) : null;
    for (const example of this.examples.values()) {
      if (allow && !allow.has(example.datasetId)) continue;
      counts.set(example.datasetId, (counts.get(example.datasetId) ?? 0) + 1);
    }
    return counts;
  }

  async saveExamples(examples: DatasetExample[]): Promise<void> {
    for (const ex of examples) this.examples.set(ex.id, ex);
  }

  async listExamples(
    datasetId: DatasetId,
    exampleIds?: DatasetExampleId[],
  ): Promise<DatasetExample[]> {
    const matches = Array.from(this.examples.values()).filter(
      (e) => e.datasetId === datasetId,
    );
    if (!exampleIds || exampleIds.length === 0) return matches;
    const wanted = new Set(exampleIds);
    return matches.filter((e) => wanted.has(e.id));
  }

  async listExampleIds(datasetId: DatasetId): Promise<DatasetExampleId[]> {
    return Array.from(this.examples.values())
      .filter((e) => e.datasetId === datasetId)
      .map((e) => e.id);
  }

  async findExampleById(id: DatasetExampleId): Promise<DatasetExample | null> {
    return this.examples.get(id) ?? null;
  }

  async deleteExamplesByVersionId(
    datasetId: DatasetId,
    versionId: string,
  ): Promise<number> {
    let deleted = 0;
    for (const [id, example] of this.examples.entries()) {
      if (example.datasetId === datasetId && example.versionId === versionId) {
        this.examples.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async saveVersion(version: DatasetVersionRecord): Promise<void> {
    this.versions.set(version.id, version);
  }

  async listVersions(datasetId: DatasetId): Promise<DatasetVersionRecord[]> {
    return Array.from(this.versions.values())
      .filter((version) => version.datasetId === datasetId)
      .sort((left, right) => left.versionNumber - right.versionNumber);
  }

  async countExamplesByVersionId(datasetId: DatasetId, versionId: string): Promise<number> {
    return Array.from(this.examples.values()).filter(
      (example) => example.datasetId === datasetId && example.versionId === versionId,
    ).length;
  }
}
