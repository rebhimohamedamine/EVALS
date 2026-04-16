import type {
  ConversationEvalResult,
  ConversationEvalRunId,
} from "../../domain/conversation-eval";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import { ConversationEvalRunNotFoundError } from "../evaluation-errors";

export class ListConversationEvalResultsUseCase {
  constructor(private readonly evalRepo: ConversationEvalRepository) {}

  async execute(runId: ConversationEvalRunId): Promise<ConversationEvalResult[]> {
    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new ConversationEvalRunNotFoundError(runId);
    return this.evalRepo.listResults(runId);
  }
}

