export type SimulationCriterion = {
  id: string;
  description: string;
};

export type SimulationTarget =
  | { kind: "url"; url: string }
  | { kind: "connector"; connectorId: string };

export type UserSimPolicy = {
  persona: string;
  goal: string;
  style?: string;
  constraints?: string[];
};

export type SimulationStopCondition =
  | { type: "max_turns" }
  | { type: "user_done" }
  | { type: "goal_satisfied"; minScore: number; confirmTurns?: number }
  | { type: "judge_fail"; minTurnScore: number }
  | { type: "agent_error" };

export type SimulationStopReason =
  | "max_turns"
  | "user_done"
  | "goal_satisfied"
  | "judge_fail"
  | "agent_error"
  | "loop_detected";

export type SimulationRunRequest = {
  projectId: string;
  apiKey: string;
  scenarioDescription: string;
  criteria: SimulationCriterion[];
  target: SimulationTarget;
  maxTurns: number;
  conversationId?: string;
  policy?: UserSimPolicy;
  stopConditions?: SimulationStopCondition[];
  trajectoryMetrics?: Array<
    | "trajectory_quality"
    | "goal_completion"
    | "agentic_planning_quality"
    | "answer_correctness"
    | "final_answer_faithfulness"
  >;
};

export type SimulationTurn = {
  turnIndex: number;
  userMessage: string;
  agentMessage: string;
  toolCalls: Array<{ name: string; arguments?: unknown }>;
  judgeScore: number;
  judgePassed: boolean;
  judgeDetail?: string;
  goalProgress?: number;
};

export type SimulationVerdict = {
  passed: boolean;
  score: number;
  summary: string;
};

export type SimulationTrajectoryMetric = {
  metric: string;
  score: number;
  passed: boolean;
  detail?: string;
};

export type SimulationRunResult = {
  traceId: string;
  turns: SimulationTurn[];
  stopReason: SimulationStopReason;
  verdict: SimulationVerdict;
  trajectoryMetrics: SimulationTrajectoryMetric[];
};
