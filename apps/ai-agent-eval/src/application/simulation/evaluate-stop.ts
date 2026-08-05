import type {
  SimulationStopCondition,
  SimulationStopReason,
} from "./simulation.types";

export type EvaluateStopContext = {
  conditions: ReadonlyArray<SimulationStopCondition>;
  turnIndex: number;
  maxTurns: number;
  userDone: boolean;
  recentGoalScores: ReadonlyArray<number>;
  lastTurnPassed: boolean;
  agentError?: boolean;
  loopDetected?: boolean;
};

export function evaluateSimulationStop(
  ctx: EvaluateStopContext,
): SimulationStopReason | null {
  if (ctx.agentError) return "agent_error";
  if (ctx.loopDetected) return "loop_detected";

  for (const condition of ctx.conditions) {
    switch (condition.type) {
      case "user_done":
        if (ctx.userDone) return "user_done";
        break;
      case "goal_satisfied": {
        const confirmTurns = Math.max(1, condition.confirmTurns ?? 1);
        const recent = ctx.recentGoalScores.slice(-confirmTurns);
        if (
          recent.length >= confirmTurns &&
          recent.every((score) => score >= condition.minScore)
        ) {
          return "goal_satisfied";
        }
        break;
      }
      case "judge_fail": {
        const lastScore = ctx.recentGoalScores.at(-1);
        if (
          !ctx.lastTurnPassed ||
          (lastScore !== undefined && lastScore < condition.minTurnScore)
        ) {
          return "judge_fail";
        }
        break;
      }
      case "agent_error":
      case "max_turns":
        break;
    }
  }

  if (ctx.turnIndex + 1 >= ctx.maxTurns) return "max_turns";
  return null;
}
