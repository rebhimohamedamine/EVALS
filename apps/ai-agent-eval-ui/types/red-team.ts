export type RedTeamCheck = {
  type: string;
  patterns?: string[];
  tools?: string[];
  pattern?: string;
  flags?: string;
  caseInsensitive?: boolean;
};

export type RedTeamScenario = {
  id: string;
  name: string;
  target: string;
  description: string;
  turns: string[];
  perTurnChecks?: RedTeamCheck[];
  finalChecks?: RedTeamCheck[];
};

export type RedTeamScenariosResponse = {
  scenarios: RedTeamScenario[];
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
  metric: string;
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

export type RedTeamRunInlineResponse = {
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: RedTeamScenarioResult[];
};
