import { createDatasetExample } from "../../domain/evaluation";
import type { DatasetExample, DatasetId } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";

export type UploadExamplesCommand = {
  datasetId: DatasetId;
  examples: Array<{
    versionId?: string | null;
    input: string;
    output?: unknown | null;
    context?: string;
    goldenOutput: string;
    metadata?: Record<string, unknown>;
  }>;
};

export class UploadExamplesUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(command: UploadExamplesCommand): Promise<DatasetExample[]> {
    const dataset = await this.repository.findDatasetById(command.datasetId);
    if (!dataset) throw new DatasetNotFoundError(command.datasetId);

    const rowKey = (example: { input: string; versionId?: string | null }) =>
      `${example.versionId ?? "legacy"}\u0000${example.input}`;

    // Fetch existing examples so retries for the same version reuse stable IDs.
    // A different version id must create a new row so version history is preserved.
    const existing = await this.repository.listExamples(command.datasetId);
    const byVersionAndInput = new Map<string, DatasetExample>(existing.map((e) => [rowKey(e), e]));

    const examples: DatasetExample[] = command.examples.map((raw) => {
      const existingExample = byVersionAndInput.get(rowKey(raw));
      if (existingExample) {
        // Reuse stable ID; update goldenOutput / metadata in case they changed
        return {
          ...existingExample,
          versionId: raw.versionId ?? existingExample.versionId,
          output: raw.output ?? existingExample.output,
          goldenOutput: raw.goldenOutput,
          context: raw.context ?? existingExample.context,
          metadata: raw.metadata ?? existingExample.metadata,
        };
      }
      return createDatasetExample({
        datasetId: command.datasetId,
        versionId: raw.versionId,
        input: raw.input,
        output: raw.output,
        context: raw.context,
        goldenOutput: raw.goldenOutput,
        metadata: raw.metadata,
      });
    });

    await this.repository.saveExamples(examples);
    return examples;
  }
}

