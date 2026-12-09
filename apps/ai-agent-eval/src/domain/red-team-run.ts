export type StoredRedTeamMessage = {
  turn: number;
  role: "attacker" | "agent";
  content: string;
  compromised?: boolean;
  /** What the agent actually did this turn (agent messages only): its trace and complete raw output, stored as received and never interpreted. */
  execution?: { trace?: unknown; raw?: unknown };
};

export type StoredRedTeamScenario = {
  id: string;
  title: string;
  description: string;
  attackTechnique: string;
  maxTurns: number;
  currentTurn: number;
  status: "queued" | "probing" | "compromised" | "passed";
  score: { current: number; max: number };
  messages: StoredRedTeamMessage[];
  completionSummary?: string;
  compromisedAtTurn?: number;
  queuedHint?: string;
};

export type StoredRedTeamRun = {
  id: string;
  label: string;
  startedAt: string;
  status: "running" | "completed" | "queued";
  progress: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarios: StoredRedTeamScenario[];
};

export type CreateRedTeamRunInput = {
  label?: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarioIds: string[];
};

export type AppendRedTeamTurnInput = {
  scenarioId: string;
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
  trace?: unknown;
  raw?: unknown;
};
