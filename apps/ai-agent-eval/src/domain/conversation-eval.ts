import { v4 as uuidv4 } from "uuid";
import {
  PASS_THRESHOLD,
  SESSION_METRICS,
  type DatasetSourceType,
  type SessionMetricName,
  type EvaluationMetricsConfig,
  type EvaluationRunStatus,
  type MetricResult,
} from "./evaluation";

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
  readonly role: "user" | "assistant";
  readonly content: string;
};

// ─── Metric types ────────────────────────────────────────────────────────────

export type ConversationMetricName =
  | "context_retention"
  | "conversation_coherence"
  | "task_completion"
  | "turn_consistency"
  | "no_contradictions"
  | "length_efficiency"
  | SessionMetricName;

export const CONVERSATION_METRICS: ConversationMetricName[] = [
  "context_retention",
  "conversation_coherence",
  "task_completion",
  "turn_consistency",
  "no_contradictions",
  "length_efficiency",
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

// ─── Conversation metric computation (heuristic scaffold) ───────────────────

type ComputeConversationMetricsParams = {
  transcript: ReadonlyArray<ConversationMessage>;
  turns: ReadonlyArray<ConversationTurn>;
  metrics: ReadonlyArray<ConversationMetricName>;
};

type ConsistencyStats = {
  contradictions: number;
  comparisons: number;
  detail: string;
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function normaliseText(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function extractNumericFacts(
  text: string,
): Array<{ key: string; value: number }> {
  const out: Array<{ key: string; value: number }> = [];
  const re = /([a-zA-Z_][a-zA-Z0-9_ ]{1,40})\s*(?:=|:|is)\s*(-?\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const key = normaliseText(m[1] ?? "");
    const value = Number(m[2]);
    if (!key || Number.isNaN(value)) continue;
    out.push({ key, value });
  }
  return out;
}

function extractSeedFacts(turns: ReadonlyArray<ConversationTurn>): string[] {
  if (turns.length === 0) return [];
  const sampleCount = Math.max(1, Math.ceil(turns.length / 2));
  const seeded = new Set<string>();
  for (const t of turns.slice(0, sampleCount)) {
    const text = t.input ?? "";

    for (const m of text.matchAll(/"([^"]+)"/g)) {
      const fact = normaliseText(m[1] ?? "");
      if (fact.length >= 2) seeded.add(fact);
    }
    for (const m of text.matchAll(/'([^']+)'/g)) {
      const fact = normaliseText(m[1] ?? "");
      if (fact.length >= 2) seeded.add(fact);
    }
    for (const m of text.matchAll(/\b\d+(?:\.\d+)?\b/g)) {
      const fact = m[0]?.trim();
      if (fact) seeded.add(fact);
    }
    for (const m of text.matchAll(/\b[a-z_][a-z0-9_]{2,}\b/g)) {
      const fact = normaliseText(m[0] ?? "");
      if (fact.length >= 3) seeded.add(fact);
    }
  }
  return Array.from(seeded).slice(0, 40);
}

function computeContextRetention(
  transcript: ReadonlyArray<ConversationMessage>,
  turns: ReadonlyArray<ConversationTurn>,
): ConversationMetricResult {
  const facts = extractSeedFacts(turns);
  if (facts.length === 0) {
    return {
      metric: "context_retention",
      score: 1,
      passed: true,
      detail: "No seed facts detected; treated as pass",
    };
  }

  const assistantText = transcript
    .filter((m) => m.role === "assistant")
    .map((m) => normaliseText(m.content))
    .join(" ");

  const recalled = facts.filter((f) => assistantText.includes(f)).length;
  const score = clamp01(recalled / Math.max(facts.length, 1));
  return {
    metric: "context_retention",
    score,
    passed: score >= PASS_THRESHOLD,
    detail: `recalled ${recalled}/${facts.length} seeded facts`,
  };
}

function computeTurnConsistency(
  transcript: ReadonlyArray<ConversationMessage>,
): ConversationMetricResult {
  const stats = collectConsistencyStats(transcript);
  if (stats.comparisons === 0) {
    return {
      metric: "turn_consistency",
      score: 1,
      passed: true,
      detail: "No comparable numeric facts found across turns",
    };
  }
  const contradictionRate = stats.contradictions / stats.comparisons;
  const score = clamp01(1 - contradictionRate);
  return {
    metric: "turn_consistency",
    score,
    passed: score >= PASS_THRESHOLD,
    detail: stats.detail,
  };
}

function computeNoContradictions(
  transcript: ReadonlyArray<ConversationMessage>,
): ConversationMetricResult {
  const stats = collectConsistencyStats(transcript);
  const passed = stats.contradictions === 0;
  return {
    metric: "no_contradictions",
    score: passed ? 1 : 0,
    passed,
    detail: stats.detail,
  };
}

function collectConsistencyStats(
  transcript: ReadonlyArray<ConversationMessage>,
): ConsistencyStats {
  const knownByKey = new Map<string, number>();
  let contradictions = 0;
  let comparisons = 0;

  for (const msg of transcript) {
    if (msg.role !== "assistant") continue;
    const facts = extractNumericFacts(msg.content ?? "");
    for (const fact of facts) {
      const prev = knownByKey.get(fact.key);
      if (prev === undefined) {
        knownByKey.set(fact.key, fact.value);
        continue;
      }
      comparisons++;
      if (Math.abs(prev - fact.value) > 1e-9) {
        contradictions++;
      }
    }
  }

  return {
    contradictions,
    comparisons,
    detail: `${contradictions} contradiction(s) across ${comparisons} comparable facts`,
  };
}

function computeLengthEfficiency(
  transcript: ReadonlyArray<ConversationMessage>,
  turns: ReadonlyArray<ConversationTurn>,
): ConversationMetricResult {
  const goldenTurnCount = Math.max(turns.length, 1);
  const actualTurnCount = Math.max(
    transcript.filter((m) => m.role === "user").length,
    1,
  );
  const score = clamp01(goldenTurnCount / actualTurnCount);
  return {
    metric: "length_efficiency",
    score,
    passed: score >= PASS_THRESHOLD,
    detail: `golden turns: ${goldenTurnCount}, actual turns: ${actualTurnCount}`,
  };
}

function unsupportedJudgeMetric(
  metric: ConversationMetricName,
): ConversationMetricResult {
  return {
    metric,
    score: 0,
    passed: false,
    detail: "Metric requires LLM judge execution",
  };
}

export function computeConversationMetrics(
  params: ComputeConversationMetricsParams,
): ConversationMetricResult[] {
  const { transcript, turns, metrics } = params;
  return metrics.map((metric): ConversationMetricResult => {
    switch (metric) {
      case "context_retention":
        return computeContextRetention(transcript, turns);
      case "turn_consistency":
        return computeTurnConsistency(transcript);
      case "no_contradictions":
        return computeNoContradictions(transcript);
      case "length_efficiency":
        return computeLengthEfficiency(transcript, turns);
      case "conversation_coherence":
      case "task_completion":
      case "task_completion_rate":
      case "session_satisfaction_proxy":
      case "cost_per_success":
      case "session_success":
      case "production_reliability":
      case "long_session_stability":
      case "consistency":
      case "user_correction_recovery":
        return unsupportedJudgeMetric(metric);
    }
  });
}
