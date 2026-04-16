import type { ConversationEvalRun } from "../../domain/conversation-eval";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";

export class ListConversationEvalRunsUseCase {
  constructor(private readonly evalRepo: ConversationEvalRepository) {}

  async execute(datasetId?: string): Promise<ConversationEvalRun[]> {
    return this.evalRepo.listRuns(datasetId);
  }
}

