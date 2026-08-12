import { describe, expect, it } from "vitest";
import { buildJudgePrompt } from "../llm-judge-prompt-builder";
import { FAITHFULNESS_CRITERIA } from "../llm-judge-seeds";

describe("buildJudgePrompt", () => {
  it("includes only requested metric criteria", () => {
    const prompt = buildJudgePrompt({
      level: "span",
      payload: {
        user_message: "What is SQL?",
        assistant_message: "SQL is a query language.",
      },
      metricNames: ["faithfulness"],
    });

    expect(prompt.system).toContain("precise evaluation engine");
    expect(prompt.user).toContain("faithfulness");
    expect(prompt.user).toContain(FAITHFULNESS_CRITERIA.trim());
    expect(prompt.user).not.toContain("relevance");
  });

  it("applies criteria overrides", () => {
    const prompt = buildJudgePrompt({
      level: "span",
      payload: {
        user_message: "Hi",
        assistant_message: "Hello",
      },
      metricNames: ["faithfulness"],
      criteriaByMetric: {
        faithfulness: "\nCustom faithfulness rubric.",
      },
      systemPrompt: "Custom system prompt.",
    });

    expect(prompt.system).toBe("Custom system prompt.");
    expect(prompt.user).toContain("Custom faithfulness rubric.");
  });

  it("appends few-shot calibration examples", () => {
    const prompt = buildJudgePrompt({
      level: "span",
      payload: {
        user_message: "Hi",
        assistant_message: "Hello",
      },
      metricNames: ["instruction_adherence"],
      fewShotExamples: [
        {
          input: "Say hi",
          output: "Hello!",
          score: 0.95,
          reason: "Direct and on-instruction.",
          verdict: "disagree",
        },
      ],
    });

    expect(prompt.user).toContain("Few-shot calibration examples");
    expect(prompt.user).toContain("Say hi");
    expect(prompt.user).toContain("Score: 0.95");
  });

  it("compacts duplicated trace telemetry before judging", () => {
    const assistantMessage = "This is the final answer.";
    const verboseTelemetry = JSON.stringify({
      role: "assistant",
      parts: [{ type: "text", text: assistantMessage }],
      repeated: "x".repeat(2000),
    });
    const prompt = buildJudgePrompt({
      level: "trace",
      payload: {
        user_message: "What is this database?",
        assistant_message: assistantMessage,
        execution_steps: [
          {
            name: "messages",
            component: "code",
            output: verboseTelemetry,
          },
          {
            name: "tool.getSchema",
            component: "code",
            output: "schema: " + "column ".repeat(400),
          },
        ],
      },
      metricNames: ["agentic_planning_quality"],
    });

    expect(prompt.user).toContain(
      "Output omitted: duplicated telemetry or final-message payload.",
    );
    expect(prompt.user).toContain("[truncated");
    expect(prompt.user).not.toContain(verboseTelemetry);
  });
});
