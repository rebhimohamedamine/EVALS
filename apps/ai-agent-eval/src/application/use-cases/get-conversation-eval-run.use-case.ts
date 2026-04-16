import type {
  ConversationEvalRun,
  ConversationEvalRunId,
} from "../../domain/conversation-eval";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import { ConversationEvalRunNotFoundError } from "../evaluation-errors";

export class GetConversationEvalRunUseCase {
  constructor(private readonly evalRepo: ConversationEvalRepository) {}

  async execute(runId: ConversationEvalRunId): Promise<ConversationEvalRun> {
    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new ConversationEvalRunNotFoundError(runId);
    return run;
  }
}

