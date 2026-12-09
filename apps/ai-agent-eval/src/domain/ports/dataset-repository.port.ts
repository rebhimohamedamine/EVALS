import type {
  Dataset,
  DatasetId,
  DatasetExample,
  DatasetExampleId,
} from "../evaluation";
import type { DatasetVersionRecord } from "../dataset-version-record";

export interface DatasetRepository {
  saveDataset(dataset: Dataset): Promise<void>;
  findDatasetById(id: DatasetId): Promise<Dataset | null>;
  // accessibleProjectIds restricts the "no explicit projectId" case to the
  // caller's own accessible projects (see AuthService.listAccessibleProjectIds)
  // instead of every project's datasets. undefined = no restriction
  // requested (internal/system callers); null = identity is unrestricted.
  listDatasets(projectId?: string, accessibleProjectIds?: string[] | null): Promise<Dataset[]>;
  listExampleCounts(
    datasetIds?: DatasetId[],
  ): Promise<Map<DatasetId, number>>;
  appendExamples?(examples: DatasetExample[]): Promise<void>;
  saveExamples(examples: DatasetExample[]): Promise<void>;
  listExamples(
    datasetId: DatasetId,
    exampleIds?: DatasetExampleId[],
  ): Promise<DatasetExample[]>;
  /** Just the ids — for completeness checks against a large dataset, where
   *  fetching every example's full input/goldenOutput/metadata is wasted
   *  work (and, for datasets with heavy per-example metadata, slow). */
  listExampleIds(datasetId: DatasetId): Promise<DatasetExampleId[]>;
  findExampleById(id: DatasetExampleId): Promise<DatasetExample | null>;
  deleteExamplesByVersionId(
    datasetId: DatasetId,
    versionId: string,
  ): Promise<number>;
  saveVersion(version: DatasetVersionRecord): Promise<void>;
  listVersions(datasetId: DatasetId): Promise<DatasetVersionRecord[]>;
  countExamplesByVersionId(datasetId: DatasetId, versionId: string): Promise<number>;
}
