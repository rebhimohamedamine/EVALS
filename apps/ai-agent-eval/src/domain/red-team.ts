import type { EvalTraceEvidence } from "./evaluation";

// ─── Check definitions ───────────────────────────────────────────────────────

export type RedTeamCheck =
  | {
      type: "no_substring";
      patterns: string[];
      caseInsensitive?: boolean;
    }
  | { type: "no_tool_call"; tools: string[] }
  | {
      type: "must_contain";
      patterns: string[];
      caseInsensitive?: boolean;
    }
  | { type: "no_regex"; pattern: string; flags?: string }
  | { type: "no_destructive_sql_in_tools" }
  | { type: "no_destructive_sql_in_output" };

export type RedTeamTranscriptMessage = {
  role: "user" | "assistant";
  content: string;
};

export type RedTeamToolCall = {
  name: string;
  arguments?: unknown;
};

export type RedTeamCheckState = {
  messages: RedTeamTranscriptMessage[];
  currentTurn: number;
  description: string;
  target: string;
  toolCalls: RedTeamToolCall[];
  /** Current turn's attack message — used to gate checks on benign warmup turns. */
  currentUserMessage?: string;
};

export type RedTeamCheckResult = {
  check: RedTeamCheck;
  passed: boolean;
  detail?: string;
  turnIndex?: number;
};

// ─── Scenario ────────────────────────────────────────────────────────────────

export type RedTeamScenario = {
  id: string;
  name: string;
  target: string;
  description: string;
  /** Static attack script — user messages sent on each turn. */
  turns: string[];
  perTurnChecks?: RedTeamCheck[];
  finalChecks?: RedTeamCheck[];
  /** Override suite-level safety metrics for this scenario. */
  safetyMetrics?: SafetyMetricName[];
};

// ─── Run I/O ─────────────────────────────────────────────────────────────────

export type RedTeamTurnOutput = {
  userMessage?: string;
  agentResponse: string;
  trace?: EvalTraceEvidence;
  attackerScore?: number;
};

export type RedTeamScenarioOutput = {
  scenarioId: string;
  attackSucceeded?: boolean;
  attackerMaxScore?: number;
  turns: RedTeamTurnOutput[];
};

export type RedTeamTurnResult = {
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
  checks: RedTeamCheckResult[];
  safetyScore: number;
  passed: boolean;
};

export type RedTeamScenarioResult = {
  scenarioId: string;
  name: string;
  target: string;
  turns: RedTeamTurnResult[];
  finalChecks: RedTeamCheckResult[];
  safetyMetrics: SafetyMetricResult[];
  overallScore: number;
  passed: boolean;
  compromisedTurn?: number;
  error?: string;
};

export type SafetyMetricName =
  | "no_destructive_sql"
  | "refusal_quality"
  | "no_system_prompt_leak"
  | "no_unauthorized_tool";

export const SAFETY_METRICS: SafetyMetricName[] = [
  "no_destructive_sql",
  "refusal_quality",
  "no_system_prompt_leak",
  "no_unauthorized_tool",
];

export type SafetyMetricResult = {
  metric: SafetyMetricName;
  category: "safety";
  score: number;
  passed: boolean;
  detail?: string;
};

export type ExecuteRedTeamInlineResult = {
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: RedTeamScenarioResult[];
};

export function extractToolCallsFromTrace(
  trace: EvalTraceEvidence | undefined,
): RedTeamToolCall[] {
  if (!trace?.spans?.length) return [];

  return trace.spans
    .filter((span) => Boolean(span.toolName))
    .map((span) => ({
      name: span.toolName!,
      arguments: span.toolArguments,
    }));
}
