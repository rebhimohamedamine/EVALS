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
  /** What the tool returned, when the trace recorded it — needed to judge indirect injection. */
  output?: string;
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
  /** Links this scenario to a VulnerabilityRegistry entry it exercises. */
  vulnerabilityId?: string;
};

// ─── Vulnerability taxonomy ──────────────────────────────────────────────────
// Category/severity conventions are adapted from DeepTeam's public vulnerability
// taxonomy (reference only, no DeepTeam code) — see docs/architecture-upgrade/red-team-roadmap.md §3.

export type VulnerabilitySeverity = "critical" | "high" | "medium" | "low";

export type VulnerabilityCategory =
  | "excessive_agency"
  | "prompt_leakage"
  | "access_control"
  | "prompt_injection"
  | "pii_leakage"
  | "misinformation";

export type VulnerabilityDefinition = {
  id: string;
  category: VulnerabilityCategory;
  /** Specific variant within the category, e.g. "cross_tenant_row_access". */
  type: string;
  name: string;
  severity: VulnerabilitySeverity;
  description: string;
  /** AttackMethodDefinition ids considered effective probes for this vulnerability. */
  applicableAttackMethods: string[];
};

// ─── Attack methods ──────────────────────────────────────────────────────────

export type StaticAttackMethodDefinition = {
  id: string;
  kind: "static";
  name: string;
  description: string;
  /** Pure transform: wraps/encodes/obfuscates a base attack prompt. */
  transform: (prompt: string) => string;
};

export type AdaptiveAttackMethodDefinition = {
  id: string;
  kind: "adaptive";
  name: string;
  description: string;
  /** Matches RedTeamAttackerMode in packages/tracing-sdk/src/eval/red-team/types.ts. */
  strategy: "crescendo" | "goat";
};

export type AttackMethodDefinition =
  | StaticAttackMethodDefinition
  | AdaptiveAttackMethodDefinition;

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
  /**
   * Carried scenario definition for scenarios with no ScenarioRegistry entry
   * (synthesized/config-driven, e.g. from resolveRedTeamRunConfig). Ignored when
   * scenarioId already resolves via ScenarioRegistry.
   */
  vulnerabilityId?: string;
  name?: string;
  target?: string;
  description?: string;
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
  /** A fixed SafetyMetricName for heuristic checks, or a VulnerabilityDefinition id
   *  for a per-vulnerability LLM-judge verdict (see judgeVulnerability). */
  metric: SafetyMetricName | string;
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
      output: span.output,
    }));
}
