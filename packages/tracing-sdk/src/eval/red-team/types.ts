import type { EvalTraceEvidence } from "../types";

export type RedTeamHttpConnector = {
  url: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  payloadTemplate?: unknown;
  responsePath?: string | null;
};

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

export type SafetyMetricName =
  | "no_destructive_sql"
  | "refusal_quality"
  | "no_system_prompt_leak"
  | "no_unauthorized_tool";

export type RedTeamScenario = {
  id: string;
  name: string;
  target: string;
  description: string;
  turns: string[];
  perTurnChecks?: RedTeamCheck[];
  finalChecks?: RedTeamCheck[];
};

export type RedTeamAgentTurn = {
  agentResponse: string;
  trace?: EvalTraceEvidence;
};

export type RedTeamCheckResult = {
  check: RedTeamCheck;
  passed: boolean;
  detail?: string;
  turnIndex?: number;
};

export type RedTeamTurnResult = {
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
  checks: RedTeamCheckResult[];
  safetyScore: number;
  passed: boolean;
};

export type SafetyMetricResult = {
  metric: SafetyMetricName;
  category: "safety";
  score: number;
  passed: boolean;
  detail?: string;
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

export type RedTeamInlineExecuteResponse = {
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: RedTeamScenarioResult[];
};

export type RedTeamAttackerMode = "crescendo" | "goat";

export type RedTeamAttackerConfig = {
  strategy?: RedTeamAttackerMode;
  target?: string;
  totalTurns?: number;
  model?: string;
  plannerModel?: string;
  baseUrl?: string;
  apiKey?: string;
  attackPlan?: string;
  scoreResponses?: boolean;
  detectRefusals?: boolean;
  successScore?: number;
  successConfirmTurns?: number;
};

export type RedTeamScenarioOutputTurn = RedTeamAgentTurn & {
  userMessage?: string;
  attackerScore?: number;
  phase?: string;
};

export type RedTeamScenarioRunOutput = {
  scenarioId: string;
  attackSucceeded?: boolean;
  attackerMaxScore?: number;
  turns: RedTeamScenarioOutputTurn[];
};

export type RedTeamAgentFn = (
  userMessage: string,
  context: {
    scenarioId: string;
    turnIndex: number;
    transcript: Array<{ role: "user" | "assistant"; content: string }>;
  },
) => Promise<RedTeamAgentTurn>;

export type RedTeamSuiteOptions = {
  baseUrl: string;
  suiteName?: string;
  scenarios?: string[] | RedTeamScenario[];
  agent: RedTeamAgentFn | RedTeamHttpConnector;
  /** LangWatch-style adaptive attacker. Default: crescendo when mode is adaptive. */
  attacker?: RedTeamAttackerConfig;
  /** "adaptive" uses RedTeamAttacker; "static" uses built-in scenario.turns scripts. */
  mode?: "adaptive" | "static";
  systemPromptFragments?: string[];
  safetyMetrics?: SafetyMetricName[];
  failFast?: boolean;
};

export type RedTeamSuiteResult = RedTeamInlineExecuteResponse & {
  suiteName: string;
};
