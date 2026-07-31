import type { DatasetId } from "../domain/evaluation";
import type { EvaluationRunId } from "../domain/evaluation";
import type {
  ConversationDatasetId,
  ConversationEvalRunId,
} from "../domain/conversation-eval";
import type { DatasetQualityReport } from "./eval-dataset-quality";

export class DatasetNotFoundError extends Error {
  constructor(id: DatasetId) {
    super(`Dataset not found: ${id}`);
    this.name = "DatasetNotFoundError";
  }
}

export class EvaluationRunNotFoundError extends Error {
  constructor(id: EvaluationRunId) {
    super(`Evaluation run not found: ${id}`);
    this.name = "EvaluationRunNotFoundError";
  }
}

export class EvaluationRunNotStoppableError extends Error {
  constructor(id: EvaluationRunId, status: string) {
    super(`Run "${id}" is already ${status} — nothing to stop.`);
    this.name = "EvaluationRunNotStoppableError";
  }
}

export class DatasetQualityGateError extends Error {
  readonly report: DatasetQualityReport;

  constructor(report: DatasetQualityReport) {
    const firstError = report.issues.find((i) => i.severity === "error");
    super(firstError?.message ?? "Dataset quality checks failed");
    this.name = "DatasetQualityGateError";
    this.report = report;
  }
}

export class EvaluationPreflightFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvaluationPreflightFailedError";
  }
}

export class ConversationDatasetNotFoundError extends Error {
  constructor(id: ConversationDatasetId) {
    super(`Conversation dataset not found: ${id}`);
    this.name = "ConversationDatasetNotFoundError";
  }
}

export class ConversationEvalRunNotFoundError extends Error {
  constructor(id: ConversationEvalRunId) {
    super(`Conversation evaluation run not found: ${id}`);
    this.name = "ConversationEvalRunNotFoundError";
  }
}

export class LlmJudgeNotConfiguredError extends Error {
  constructor(message = "LLM judge is not configured on this server") {
    super(message);
    this.name = "LlmJudgeNotConfiguredError";
  }
}
