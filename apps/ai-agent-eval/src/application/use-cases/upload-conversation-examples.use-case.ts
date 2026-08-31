import { createConversationExample } from "../../domain/conversation-eval";
import type {
  ConversationDatasetId,
  ConversationExample,
  ConversationTurn,
} from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import { syncConversationVersionsAfterUpload } from "../conversation-dataset-version-sync";
import { ConversationDatasetNotFoundError } from "../evaluation-errors";

export type UploadConversationExamplesCommand = {
  datasetId: ConversationDatasetId;
  examples: Array<{
    versionId?: string | null;
    turns: ReadonlyArray<ConversationTurn>;
    metadata?: Record<string, unknown>;
  }>;
};

function turnsKey(input: {
  versionId?: string | null;
  turns: ReadonlyArray<ConversationTurn>;
}): string {
  return JSON.stringify([
    input.versionId ?? "legacy",
    input.turns.map((t) => ({
      input: t.input.trim(),
      groundTruth: t.groundTruth,
      output: t.output,
      metadata: t.metadata,
    })),
  ]);
}

export class UploadConversationExamplesUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(
    command: UploadConversationExamplesCommand,
  ): Promise<ConversationExample[]> {
    const dataset = await this.repository.findDatasetById(command.datasetId);
    if (!dataset) throw new ConversationDatasetNotFoundError(command.datasetId);

    const existing = await this.repository.listExamples(command.datasetId);
    const byTurns = new Map<string, ConversationExample>(
      existing.map((e) => [turnsKey(e), e]),
    );

    const examples: ConversationExample[] = command.examples.map((raw) => {
      const key = turnsKey(raw);
      const existingExample = byTurns.get(key);
      if (existingExample) {
        return {
          ...existingExample,
          versionId: raw.versionId ?? existingExample.versionId,
          turns: raw.turns,
          metadata: raw.metadata ?? existingExample.metadata,
        };
      }
      return createConversationExample({
        datasetId: command.datasetId,
        versionId: raw.versionId,
        turns: raw.turns,
        metadata: raw.metadata,
      });
    });

    await this.repository.saveExamples(examples);
    await syncConversationVersionsAfterUpload(
      this.repository,
      command.datasetId,
      examples,
    );
    return examples;
  }
}
