import { createDatasetExample } from "../../domain/evaluation";
import type { DatasetExample, DatasetId } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";

export type UploadExamplesCommand = {
  datasetId: DatasetId;
  examples: Array<{
    input: string;
    context?: string;
    goldenOutput: string;
    metadata?: Record<string, string>;
  }>;
};

export class UploadExamplesUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(command: UploadExamplesCommand): Promise<DatasetExample[]> {
    const dataset = await this.repository.findDatasetById(command.datasetId);
    if (!dataset) throw new DatasetNotFoundError(command.datasetId);

    // Fetch existing examples so we can reuse stable IDs for the same inputs.
    // This is critical for the compare view: it joins results by exampleId,
    // so two runs must produce the same exampleId for the same input.
    const existing = await this.repository.listExamples(command.datasetId);
    const byInput = new Map<string, DatasetExample>(existing.map((e) => [e.input, e]));

    const examples: DatasetExample[] = command.examples.map((raw) => {
      const existingExample = byInput.get(raw.input);
      if (existingExample) {
        // Reuse stable ID; update goldenOutput / metadata in case they changed
        return {
          ...existingExample,
          goldenOutput: raw.goldenOutput,
          context: raw.context ?? existingExample.context,
          metadata: raw.metadata ?? existingExample.metadata,
        };
      }
      return createDatasetExample({
        datasetId: command.datasetId,
        input: raw.input,
        context: raw.context,
        goldenOutput: raw.goldenOutput,
        metadata: raw.metadata,
      });
    });

    await this.repository.saveExamples(examples);
    return examples;
  }
}

