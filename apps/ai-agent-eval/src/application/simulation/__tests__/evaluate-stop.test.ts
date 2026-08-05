import { describe, expect, it } from "vitest";
import { evaluateSimulationStop } from "../evaluate-stop";

describe("evaluateSimulationStop", () => {
  it("stops on user_done", () => {
    expect(
      evaluateSimulationStop({
        conditions: [{ type: "user_done" }, { type: "max_turns" }],
        turnIndex: 0,
        maxTurns: 5,
        userDone: true,
        recentGoalScores: [0.4],
        lastTurnPassed: true,
      }),
    ).toBe("user_done");
  });

  it("requires confirmTurns for goal_satisfied", () => {
    expect(
      evaluateSimulationStop({
        conditions: [
          { type: "goal_satisfied", minScore: 0.8, confirmTurns: 2 },
        ],
        turnIndex: 1,
        maxTurns: 5,
        userDone: false,
        recentGoalScores: [0.9],
        lastTurnPassed: true,
      }),
    ).toBeNull();

    expect(
      evaluateSimulationStop({
        conditions: [
          { type: "goal_satisfied", minScore: 0.8, confirmTurns: 2 },
        ],
        turnIndex: 1,
        maxTurns: 5,
        userDone: false,
        recentGoalScores: [0.9, 0.85],
        lastTurnPassed: true,
      }),
    ).toBe("goal_satisfied");
  });

  it("stops on judge_fail and max_turns", () => {
    expect(
      evaluateSimulationStop({
        conditions: [{ type: "judge_fail", minTurnScore: 0.5 }],
        turnIndex: 0,
        maxTurns: 3,
        userDone: false,
        recentGoalScores: [0.2],
        lastTurnPassed: false,
      }),
    ).toBe("judge_fail");

    expect(
      evaluateSimulationStop({
        conditions: [{ type: "max_turns" }],
        turnIndex: 2,
        maxTurns: 3,
        userDone: false,
        recentGoalScores: [0.7],
        lastTurnPassed: true,
      }),
    ).toBe("max_turns");
  });
});
