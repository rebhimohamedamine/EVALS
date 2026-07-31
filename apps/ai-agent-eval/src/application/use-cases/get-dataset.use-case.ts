import type {
  Dataset,
  DatasetId,
  DatasetExample,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";

export type GetDatasetResult = {
  dataset: Dataset;
  examples: DatasetExample[];
};

export class GetDatasetUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(id: DatasetId): Promise<GetDatasetResult> {
    const dataset = await this.repository.findDatasetById(id);
    if (!dataset) throw new DatasetNotFoundError(id);
    const examples = await this.repository.listExamples(id);
    return { dataset, examples };
  }

  /** Just the dataset row, skipping every example entirely — for callers
   *  (e.g. project-access checks) that only need dataset-level fields like
   *  `projectId` and would otherwise pay for loading every example's
   *  input/goldenOutput/metadata just to throw it away. */
  async executeDatasetOnly(id: DatasetId): Promise<Dataset> {
    const dataset = await this.repository.findDatasetById(id);
    if (!dataset) throw new DatasetNotFoundError(id);
    return dataset;
  }

  /** Just the example ids, skipping each example's input/goldenOutput/metadata —
   *  for callers (e.g. run-completeness checks) that only need the id set. */
  async executeIdsOnly(id: DatasetId): Promise<DatasetExample["id"][]> {
    return this.repository.listExampleIds(id);
  }

  /** Only the examples matching `exampleIds` — for callers (e.g. a run's
   *  detail view) that need full example bodies for just the subset of a
   *  dataset a run actually touched, not the whole dataset. Datasets with
   *  heavy per-example metadata (e.g. embedded schema/context) make loading
   *  every example needlessly expensive when a run only covers a fraction
   *  of them. */
  async executeForExampleIds(
    id: DatasetId,
    exampleIds: DatasetExample["id"][],
  ): Promise<DatasetExample[]> {
    if (exampleIds.length === 0) return [];
    return this.repository.listExamples(id, exampleIds);
  }
}
