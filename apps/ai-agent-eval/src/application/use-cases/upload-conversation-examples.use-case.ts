import { createConversationExample } from "../../domain/conversation-eval";
import type {
  ConversationDatasetId,
  ConversationExample,
  ConversationTurn,
} from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import { ConversationDatasetNotFoundError } from "../evaluation-errors";

export type UploadConversationExamplesCommand = {
  datasetId: ConversationDatasetId;
  examples: Array<{
    turns: ReadonlyArray<ConversationTurn>;
    metadata?: Record<string, string>;
  }>;
};

function turnsKey(turns: ReadonlyArray<ConversationTurn>): string {
  return JSON.stringify(
    turns.map((t) => ({
      userMessage: t.userMessage.trim(),
      goldenResponse: t.goldenResponse,
    })),
  );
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
      existing.map((e) => [turnsKey(e.turns), e]),
    );

    const examples: ConversationExample[] = command.examples.map((raw) => {
      const key = turnsKey(raw.turns);
      const existingExample = byTurns.get(key);
      if (existingExample) {
        return {
          ...existingExample,
          turns: raw.turns,
          metadata: raw.metadata ?? existingExample.metadata,
        };
      }
      return createConversationExample({
        datasetId: command.datasetId,
        turns: raw.turns,
        metadata: raw.metadata,
      });
    });

    await this.repository.saveExamples(examples);
    return examples;
  }
}

