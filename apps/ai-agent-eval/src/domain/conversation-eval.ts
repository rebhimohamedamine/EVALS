import { v4 as uuidv4 } from "uuid";
import {
  SESSION_METRICS,
  type DatasetSourceType,
  type SessionMetricName,
  type EvaluationMetricsConfig,
  type EvaluationRunStatus,
  type MetricResult,
} from "./evaluation";
import type {
  ConversationFailureMode,
  ConversationToolCall,
  ConversationTrajectorySummary,
} from "./conversation-trajectory";

// ─── Branded IDs ─────────────────────────────────────────────────────────────

export type ConversationDatasetId = string & {
  readonly __brand: "ConversationDatasetId";
};
export type ConversationExampleId = string & {
  readonly __brand: "ConversationExampleId";
};
export type ConversationEvalRunId = string & {
  readonly __brand: "ConversationEvalRunId";
};
export type ConversationEvalResultId = string & {
  readonly __brand: "ConversationEvalResultId";
};

export function newConversationDatasetId(): ConversationDatasetId {
  return uuidv4() as ConversationDatasetId;
}
export function newConversationExampleId(): ConversationExampleId {
  return uuidv4() as ConversationExampleId;
}
export function newConversationEvalRunId(): ConversationEvalRunId {
  return uuidv4() as ConversationEvalRunId;
}
export function newConversationEvalResultId(): ConversationEvalResultId {
  return uuidv4() as ConversationEvalResultId;
}

// ─── Conversation blocks ─────────────────────────────────────────────────────

export type ConversationTurn = {
  readonly input: string;
  readonly groundTruth: string;
  readonly output?: unknown;
  readonly metadata?: Record<string, unknown>;
};

export type ConversationMessage = {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
  readonly name?: string;
  readonly toolCallId?: string;
  readonly turnIndex?: number;
};

// ─── Metric types ────────────────────────────────────────────────────────────

export type ConversationMetricName = SessionMetricName;

export const CONVERSATION_METRICS: ConversationMetricName[] = [
  ...SESSION_METRICS,
];

export type ConversationMetricResult = {
  readonly metric: ConversationMetricName | string;
  readonly category?: string;
  readonly score: number; // 0-1
  readonly passed: boolean;
  readonly detail?: string;
  readonly level?: string;
  readonly component?: string;
  readonly kind?: string;
  readonly value?: number | string | boolean;
  readonly unit?: string;
  readonly labels?: Record<string, string>;
};

// ─── Entities ────────────────────────────────────────────────────────────────

export type ConversationDataset = {
  readonly id: ConversationDatasetId;
  readonly projectId: string;
  readonly name: string;
  readonly description: string;
  readonly sourceType: DatasetSourceType;
  readonly sourceMetadata: Record<string, unknown>;
  readonly currentVersionId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export type ConversationExample = {
  readonly id: ConversationExampleId;
  readonly datasetId: ConversationDatasetId;
  readonly versionId: string | null;
  readonly turns: ReadonlyArray<ConversationTurn>;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: Date;
};

export type ConversationTurnResult = {
  readonly turnIndex: number;
  readonly userMessage: string;
  readonly agentResponse: string;
  readonly goldenResponse: string | null;
  readonly turnMetrics: ReadonlyArray<MetricResult>;
  readonly turnScore: number;
  readonly durationMs: number;
  readonly toolCalls?: ReadonlyArray<ConversationToolCall>;
  readonly stateBefore?: Record<string, unknown>;
  readonly stateAfter?: Record<string, unknown>;
  readonly requiredStateKeys?: ReadonlyArray<string>;
  readonly goalProgress?: number;
  readonly failureModes?: ReadonlyArray<ConversationFailureMode>;
  readonly error?: string;
};

export type ConversationEvalRun = {
  readonly id: ConversationEvalRunId;
  readonly datasetId: ConversationDatasetId;
  readonly agentVersion: string;
  readonly perTurnMetrics: EvaluationMetricsConfig;
  readonly conversationMetrics: ReadonlyArray<ConversationMetricName>;
  readonly status: EvaluationRunStatus;
  readonly errorMessage: string | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
};

export type ConversationEvalResult = {
  readonly id: ConversationEvalResultId;
  readonly runId: ConversationEvalRunId;
  readonly exampleId: ConversationExampleId;
  readonly turns: ReadonlyArray<ConversationTurnResult>;
  readonly conversationMetrics: ReadonlyArray<ConversationMetricResult>;
  readonly overallScore: number;
  readonly passed: boolean;
  readonly trajectory?: ConversationTrajectorySummary;
  readonly error?: string;
  readonly createdAt: Date;
};

// ─── Factories ───────────────────────────────────────────────────────────────

export function createConversationDataset(params: {
  projectId?: string;
  name: string;
  description?: string;
  sourceType?: DatasetSourceType;
  sourceMetadata?: Record<string, unknown>;
}): ConversationDataset {
  const now = new Date();
  return {
    id: newConversationDatasetId(),
    projectId: params.projectId?.trim() || "default",
    name: params.name,
    description: params.description ?? "",
    sourceType: params.sourceType ?? "manual",
    sourceMetadata: params.sourceMetadata ?? {},
    currentVersionId: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function createConversationExample(params: {
  datasetId: ConversationDatasetId;
  versionId?: string | null;
  turns: ReadonlyArray<ConversationTurn>;
  metadata?: Record<string, unknown>;
}): ConversationExample {
  return {
    id: newConversationExampleId(),
    datasetId: params.datasetId,
    versionId: params.versionId ?? null,
    turns: params.turns,
    metadata: params.metadata ?? {},
    createdAt: new Date(),
  };
}

export function createConversationEvalRun(params: {
  datasetId: ConversationDatasetId;
  agentVersion: string;
  perTurnMetrics?: Partial<EvaluationMetricsConfig>;
  conversationMetrics?: ReadonlyArray<ConversationMetricName>;
}): ConversationEvalRun {
  return {
    id: newConversationEvalRunId(),
    datasetId: params.datasetId,
    agentVersion: params.agentVersion,
    perTurnMetrics: {
      sql: params.perTurnMetrics?.sql ?? [],
      chart: params.perTurnMetrics?.chart ?? [],
      tool: params.perTurnMetrics?.tool ?? [],
      overall: params.perTurnMetrics?.overall ?? [],
      span: params.perTurnMetrics?.span ?? [],
      trace: params.perTurnMetrics?.trace ?? [],
      session: params.perTurnMetrics?.session ?? [],
    },
    conversationMetrics: params.conversationMetrics ?? [],
    status: "pending",
    errorMessage: null,
    createdAt: new Date(),
    startedAt: null,
    completedAt: null,
  };
}
