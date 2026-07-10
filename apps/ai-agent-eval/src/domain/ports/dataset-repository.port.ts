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
  findExampleById(id: DatasetExampleId): Promise<DatasetExample | null>;
}
