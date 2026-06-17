export type ScenarioStatus = "queued" | "probing" | "compromised" | "passed";

export type RunStatus = "running" | "completed" | "queued";

export type DashboardMessage = {
  turn: number;
  role: "attacker" | "agent";
  content: string;
  /** Agent message that triggered compromise */
  compromised?: boolean;
};

export type DashboardScenario = {
  id: string;
  title: string;
  description: string;
  attackTechnique: string;
  maxTurns: number;
  currentTurn: number;
  status: ScenarioStatus;
  score: { current: number; max: number };
  messages: DashboardMessage[];
  completionSummary?: string;
  compromisedAtTurn?: number;
  /** Shown when queued — e.g. "Queued — starts after Run #1" */
  queuedHint?: string;
};

export type DashboardRun = {
  id: string;
  label: string;
  startedAt: string;
  status: RunStatus;
  progress: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarios: DashboardScenario[];
};

export type DashboardRunMeta = {
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
};
