export type SimulationCriterion = {
  id: string;
  description: string;
};

export type SimulationTarget =
  | { kind: "url"; url: string }
  | { kind: "connector"; connectorId: string };

export type SimulationRunRequest = {
  projectId: string;
  apiKey: string;
  scenarioDescription: string;
  criteria: SimulationCriterion[];
  target: SimulationTarget;
  maxTurns: number;
  conversationId?: string;
};

export type SimulationTurn = {
  turnIndex: number;
  userMessage: string;
  agentMessage: string;
  toolCalls: Array<{ name: string; arguments?: unknown }>;
  judgeScore: number;
  judgePassed: boolean;
  judgeDetail?: string;
};

export type SimulationVerdict = {
  passed: boolean;
  score: number;
  summary: string;
};

export type SimulationRunResult = {
  traceId: string;
  turns: SimulationTurn[];
  verdict: SimulationVerdict;
};
