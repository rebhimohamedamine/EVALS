import type {
  ConversationEvalResult,
  ConversationEvalRun,
  ConversationEvalRunId,
} from "../conversation-eval";
import type { EvaluationRunStatus } from "../evaluation";

export interface ConversationEvalRepository {
  saveRun(run: ConversationEvalRun): Promise<void>;
  updateRun(run: ConversationEvalRun): Promise<void>;
  findRunById(id: ConversationEvalRunId): Promise<ConversationEvalRun | null>;
  listRuns(datasetId?: string): Promise<ConversationEvalRun[]>;
  saveResult(result: ConversationEvalResult): Promise<void>;
  listResults(runId: ConversationEvalRunId): Promise<ConversationEvalResult[]>;
  updateRunStatus(
    id: ConversationEvalRunId,
    status: EvaluationRunStatus,
    patch?: Partial<
      Pick<ConversationEvalRun, "errorMessage" | "startedAt" | "completedAt">
    >,
  ): Promise<void>;
}

