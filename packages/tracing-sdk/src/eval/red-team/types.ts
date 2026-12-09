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
  /** Taxonomy metadata for scenarios resolved from a RedTeamRunConfig — carried through
   *  to grading (see RedTeamScenarioOutput) for scenarios with no ScenarioRegistry entry. */
  vulnerabilityId?: string;
  attackMethodId?: string;
  attackMethodKind?: "static" | "adaptive";
  /** Seed objective for the adaptive attacker — only set for adaptive-method variants. */
  attackPlan?: string;
};

export type RedTeamVulnerabilityCategory =
  | "excessive_agency"
  | "prompt_leakage"
  | "access_control"
  | "prompt_injection"
  | "pii_leakage"
  | "misinformation";

export type RedTeamVulnerabilitySeverity =
  | "critical"
  | "high"
  | "medium"
  | "low";

/** Mirrors apps/ai-agent-eval's RedTeamRunConfig — declarative alternative to picking
 *  scenario ids by hand: "test these vulnerability categories with these attack methods." */
export type RedTeamRunConfig = {
  vulnerabilityCategories: RedTeamVulnerabilityCategory[];
  attackMethods: string[];
  severityThreshold?: RedTeamVulnerabilitySeverity;
  turnBudget: number;
  /** Config-driven runs: also add the hand-written scenarios for matching vulnerabilities (default true). */
  includeHandWritten?: boolean;
};

export type RedTeamAgentTurn = {
  agentResponse: string;
  trace?: EvalTraceEvidence;
  /** The agent's complete output exactly as it returned it (any JSON). Stored and shown for
   *  inspection only; it is never parsed and never given to the judge. */
  raw?: unknown;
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
  /** Carried through to executeRedTeamInline/finalizeRedTeamRun for scenarios with no
   *  ScenarioRegistry entry — see scenarioFromOutput in the backend's
   *  execute-red-team-inline.use-case.ts. */
  vulnerabilityId?: string;
  name?: string;
  target?: string;
  description?: string;
};

/** One completed turn, reported live as it happens — for onTurnComplete callers
 *  (progress printing, persisting via appendRedTeamTurn) that need it before the whole
 *  scenario finishes, unlike RedTeamScenarioRunOutput which is only available at the end. */
export type RedTeamTurnLog = {
  scenarioId: string;
  scenarioName: string;
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
  trace?: EvalTraceEvidence;
  raw?: unknown;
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
  /** Bearer token for evals (`EVAL_API_KEY`). */
  apiKey?: string;
  baseUrl: string;
  suiteName?: string;
  /**
   * Legacy path: explicit scenario ids (default: every ScenarioRegistry scenario) or
   * inline RedTeamScenario objects. Mutually exclusive with `config` — `config` takes
   * precedence when both are given.
   */
  scenarios?: string[] | RedTeamScenario[];
  /**
   * Phase-4 path: "test these vulnerability categories with these attack methods" —
   * resolved server-side (hand-written ScenarioRegistry entries + synthesized test-bank
   * variants) via createRedTeamRun, covering the full vulnerability × attack-method
   * matrix instead of just the 4 legacy scenarios.
   */
  config?: RedTeamRunConfig;
  agent: RedTeamAgentFn | RedTeamHttpConnector;
  /**
   * LangWatch-style adaptive attacker. Default: crescendo when mode is adaptive.
   * For a `config`-driven run, each adaptive scenario gets its own attacker seeded with
   * that scenario's synthesized `attackPlan` — this config supplies the shared
   * defaults (turns/model/scoring), not the objective itself.
   */
  attacker?: RedTeamAttackerConfig;
  /** "adaptive" uses RedTeamAttacker; "static" uses built-in scenario.turns scripts.
   *  Ignored for `config`-driven runs — each resolved scenario's own attackMethodKind
   *  decides static vs adaptive per scenario instead of one suite-wide mode. */
  mode?: "adaptive" | "static";
  systemPromptFragments?: string[];
  safetyMetrics?: SafetyMetricName[];
  failFast?: boolean;
  /** Persist a run via createRedTeamRun/startRedTeamScenario/appendRedTeamTurn/
   *  finalizeRedTeamRun instead of a one-shot executeRedTeamInline call, so progress is
   *  visible in the dashboard as it happens. Default: true when `config` is given
   *  (there's a run worth watching); false for the legacy path (unchanged behavior). */
  persistRun?: boolean;
  /** Config-driven runs only: how many scenarios to run in parallel (default 1). */
  scenarioConcurrency?: number;
  projectId?: string;
  runLabel?: string;
  targetModel?: string;
  /** Called as each turn completes, before the whole scenario (or run) finishes. */
  onTurnComplete?: (turn: RedTeamTurnLog) => void;
  /**
   * Called right before each scenario starts (before it's marked "started" when
   * persisting). For a caller running against a stateful sandbox target, this is
   * where to reset it — otherwise one scenario's compromise (e.g. a dropped table)
   * leaks into the next scenario's starting state.
   */
  onScenarioStart?: (scenario: RedTeamScenario) => void | Promise<void>;
};

export type RedTeamSuiteResult = RedTeamInlineExecuteResponse & {
  suiteName: string;
};
