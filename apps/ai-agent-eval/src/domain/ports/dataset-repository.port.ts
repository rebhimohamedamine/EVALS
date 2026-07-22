import type {
  Dataset,
  DatasetId,
  DatasetExample,
  DatasetExampleId,
} from "../evaluation";

export interface DatasetRepository {
  saveDataset(dataset: Dataset): Promise<void>;
  findDatasetById(id: DatasetId): Promise<Dataset | null>;
  listDatasets(projectId?: string): Promise<Dataset[]>;
  listExampleCounts(): Promise<Map<DatasetId, number>>;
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
}
