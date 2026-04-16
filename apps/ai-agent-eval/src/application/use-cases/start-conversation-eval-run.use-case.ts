import { createConversationEvalRun } from "../../domain/conversation-eval";
import type {
  ConversationEvalRun,
  ConversationMetricName,
  ConversationDatasetId,
} from "../../domain/conversation-eval";
import type { EvaluationMetricsConfig } from "../../domain/evaluation";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import { ConversationDatasetNotFoundError } from "../evaluation-errors";

export type StartConversationEvalRunCommand = {
  datasetId: ConversationDatasetId;
  agentVersion: string;
  perTurnMetrics?: Partial<EvaluationMetricsConfig>;
  conversationMetrics?: ReadonlyArray<ConversationMetricName>;
};

export class StartConversationEvalRunUseCase {
  constructor(
    private readonly datasetRepo: ConversationDatasetRepository,
    private readonly evalRepo: ConversationEvalRepository,
  ) {}

  async execute(
    command: StartConversationEvalRunCommand,
  ): Promise<ConversationEvalRun> {
    const dataset = await this.datasetRepo.findDatasetById(command.datasetId);
    if (!dataset) throw new ConversationDatasetNotFoundError(command.datasetId);

    const run = createConversationEvalRun({
      datasetId: command.datasetId,
      agentVersion: command.agentVersion,
      perTurnMetrics: command.perTurnMetrics,
      conversationMetrics: command.conversationMetrics,
    });
    await this.evalRepo.saveRun(run);
    return run;
  }
}

