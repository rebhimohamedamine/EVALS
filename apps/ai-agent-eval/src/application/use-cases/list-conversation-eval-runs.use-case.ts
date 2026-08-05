import type { ConversationEvalRun } from "../../domain/conversation-eval";
import type {
  ConversationEvalRepository,
  ListConversationRunsFilter,
} from "../../domain/ports/conversation-eval-repository.port";

export class ListConversationEvalRunsUseCase {
  constructor(private readonly evalRepo: ConversationEvalRepository) {}

  async execute(filter?: ListConversationRunsFilter): Promise<ConversationEvalRun[]> {
    return this.evalRepo.listRuns(filter);
  }
}
