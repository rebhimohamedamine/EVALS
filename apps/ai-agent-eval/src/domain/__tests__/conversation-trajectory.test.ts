import { describe, expect, it } from "vitest";
import {
  analyzeConversationTrajectory,
  detectConversationTurnFailures,
} from "../conversation-trajectory";

describe("conversation trajectory", () => {
  it("detects context drop when required state keys are missing", () => {
    const failures = detectConversationTurnFailures({
      turnIndex: 1,
      userMessage: "use the previous order id",
      assistantMessage: "which order?",
      requiredStateKeys: ["orderId"],
      stateBefore: {},
    });

    expect(failures).toEqual(["context_drop"]);
  });

  it("detects looping responses and scores trajectory down", () => {
    const summary = analyzeConversationTrajectory(
      [
        {
          turnIndex: 0,
          userMessage: "book a flight",
          assistantMessage: "I can help with that booking request.",
          goalProgress: 0.2,
        },
        {
          turnIndex: 1,
          userMessage: "from Tunis to Paris",
          assistantMessage: "I can help with that booking request.",
          goalProgress: 0.2,
          requiredStateKeys: ["origin"],
          stateBefore: { origin: "Tunis" },
        },
      ],
      "max_turns",
    );

    expect(summary.failureModes).toContain("looping");
    expect(summary.score).toBeLessThan(0.5);
    expect(summary.completed).toBe(false);
  });

  it("marks goal completion when progress reaches 1", () => {
    const summary = analyzeConversationTrajectory(
      [
        {
          turnIndex: 0,
          userMessage: "refund order 12",
          assistantMessage: "looking up order 12",
          toolCalls: [{ name: "lookup_order", arguments: { id: 12 }, result: { ok: true } }],
          goalProgress: 0.5,
          stateAfter: { orderId: 12 },
        },
        {
          turnIndex: 1,
          userMessage: "confirm refund",
          assistantMessage: "refunded",
          requiredStateKeys: ["orderId"],
          stateBefore: { orderId: 12 },
          goalProgress: 1,
        },
      ],
      "goal_reached",
    );

    expect(summary.failureModes).toEqual([]);
    expect(summary.completed).toBe(true);
    expect(summary.goalProgress).toBe(1);
    expect(summary.score).toBeGreaterThanOrEqual(0.75);
  });
});
