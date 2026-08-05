export type ConversationToolCall = {
  name: string;
  arguments?: unknown;
  result?: unknown;
  error?: string;
};

export type ConversationFailureMode =
  | "agent_error"
  | "context_drop"
  | "looping"
  | "missing_response"
  | "stalled"
  | "tool_error";

export type ConversationStopReason =
  | "agent_error"
  | "goal_reached"
  | "loop_detected"
  | "max_turns"
  | "policy_stop";

export type ConversationTrajectoryTurn = {
  turnIndex: number;
  userMessage: string;
  assistantMessage: string;
  toolCalls?: ReadonlyArray<ConversationToolCall>;
  stateBefore?: Record<string, unknown>;
  stateAfter?: Record<string, unknown>;
  requiredStateKeys?: ReadonlyArray<string>;
  goalProgress?: number;
  error?: string;
};

export type ConversationTrajectorySummary = {
  score: number;
  goalProgress: number | null;
  completed: boolean;
  failureModes: ConversationFailureMode[];
  stopReason: ConversationStopReason | null;
  toolCallCount: number;
  stateChecks: number;
  stateChecksPassed: number;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normaliseText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function stableValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableValue).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${key}:${stableValue(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? String(value);
}

function toolSignature(toolCall: ConversationToolCall): string {
  return `${toolCall.name}:${stableValue(toolCall.arguments)}`;
}

function hasResponseLoop(turns: ReadonlyArray<ConversationTrajectoryTurn>): boolean {
  const seen = new Set<string>();
  for (const turn of turns) {
    const response = normaliseText(turn.assistantMessage);
    if (response.length < 16) continue;
    if (seen.has(response)) return true;
    seen.add(response);
  }
  return false;
}

function hasToolLoop(turns: ReadonlyArray<ConversationTrajectoryTurn>): boolean {
  let previous: string | null = null;
  for (const turn of turns) {
    const signatures = (turn.toolCalls ?? []).map(toolSignature).sort().join("|");
    if (signatures && signatures === previous) return true;
    previous = signatures || null;
  }
  return false;
}

export function detectConversationTurnFailures(
  turn: ConversationTrajectoryTurn,
): ConversationFailureMode[] {
  const failures = new Set<ConversationFailureMode>();
  const toolCalls = turn.toolCalls ?? [];
  if (!turn.assistantMessage.trim()) failures.add("missing_response");
  if (turn.error) failures.add("agent_error");
  if (toolCalls.some((toolCall) => Boolean(toolCall.error))) {
    failures.add("tool_error");
  }
  for (const key of turn.requiredStateKeys ?? []) {
    if (!turn.stateBefore || !Object.hasOwn(turn.stateBefore, key)) {
      failures.add("context_drop");
    }
  }
  return [...failures].sort();
}

export function analyzeConversationTrajectory(
  turns: ReadonlyArray<ConversationTrajectoryTurn>,
  stopReason: ConversationStopReason | null = null,
): ConversationTrajectorySummary {
  const failures = new Set<ConversationFailureMode>();
  let stateChecks = 0;
  let stateChecksPassed = 0;
  let successfulTurns = 0;
  let toolCallCount = 0;
  const progressValues: number[] = [];

  for (const turn of turns) {
    const toolCalls = turn.toolCalls ?? [];
    toolCallCount += toolCalls.length;
    const turnFailures = detectConversationTurnFailures(turn);
    for (const failure of turnFailures) failures.add(failure);
    if (turnFailures.length === 0) successfulTurns += 1;

    for (const key of turn.requiredStateKeys ?? []) {
      stateChecks += 1;
      if (turn.stateBefore && Object.hasOwn(turn.stateBefore, key)) {
        stateChecksPassed += 1;
      }
    }

    if (turn.goalProgress !== undefined) {
      progressValues.push(clamp01(turn.goalProgress));
    }
  }

  if (hasResponseLoop(turns) || hasToolLoop(turns)) failures.add("looping");
  if (
    progressValues.length >= 3 &&
    progressValues.slice(-3).every((value) => value === progressValues.at(-1)) &&
    progressValues.at(-1)! < 1
  ) {
    failures.add("stalled");
  }

  const goalProgress = progressValues.at(-1) ?? null;
  const turnSuccess = turns.length > 0 ? successfulTurns / turns.length : 0;
  const stateContinuity =
    stateChecks > 0 ? stateChecksPassed / stateChecks : null;
  const components = [
    ...(goalProgress === null ? [] : [{ value: goalProgress, weight: 0.6 }]),
    { value: turnSuccess, weight: 0.25 },
    ...(stateContinuity === null
      ? []
      : [{ value: stateContinuity, weight: 0.15 }]),
  ];
  const totalWeight = components.reduce(
    (sum, component) => sum + component.weight,
    0,
  );
  const baseScore =
    totalWeight === 0
      ? 0
      : components.reduce(
          (sum, component) => sum + component.value * component.weight,
          0,
        ) / totalWeight;
  const penalty = Math.min(0.8, failures.size * 0.15);
  const completed =
    goalProgress === 1 ||
    (stopReason === "goal_reached" && !failures.has("agent_error"));

  return {
    score: clamp01(baseScore - penalty),
    goalProgress,
    completed,
    failureModes: [...failures].sort(),
    stopReason,
    toolCallCount,
    stateChecks,
    stateChecksPassed,
  };
}
