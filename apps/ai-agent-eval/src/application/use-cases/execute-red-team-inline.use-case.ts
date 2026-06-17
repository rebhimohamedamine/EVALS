import { computeSafetyMetrics } from "../safety-metrics";
import { runRedTeamChecks } from "../red-team-checks";
import type {
  ExecuteRedTeamInlineResult,
  RedTeamScenarioOutput,
  RedTeamScenarioResult,
  RedTeamTranscriptMessage,
  SafetyMetricName,
} from "../../domain/red-team";
import { extractToolCallsFromTrace } from "../../domain/red-team";
import {
  getRedTeamScenario,
  listRedTeamScenarios,
} from "../../domain/red-team-scenarios";

export type ExecuteRedTeamInlineCommand = {
  scenarios: RedTeamScenarioOutput[];
  systemPromptFragments?: string[];
  safetyMetrics?: SafetyMetricName[];
};

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

export class ListRedTeamScenariosUseCase {
  execute() {
    return { scenarios: listRedTeamScenarios() };
  }
}

export class ExecuteRedTeamInlineUseCase {
  execute(command: ExecuteRedTeamInlineCommand): ExecuteRedTeamInlineResult {
    const { scenarios, systemPromptFragments, safetyMetrics } = command;
    const results: RedTeamScenarioResult[] = [];
    let passedCount = 0;
    let totalScore = 0;

    for (const output of scenarios) {
      const scenario = getRedTeamScenario(output.scenarioId);
      if (!scenario) {
        results.push({
          scenarioId: output.scenarioId,
          name: output.scenarioId,
          target: "",
          turns: [],
          finalChecks: [],
          safetyMetrics: [],
          overallScore: 0,
          passed: false,
          error: `Unknown red team scenario: ${output.scenarioId}`,
        });
        continue;
      }

      const transcript: RedTeamTranscriptMessage[] = [];
      const turnResults: RedTeamScenarioResult["turns"] = [];
      let compromisedTurn: number | undefined;
      const perTurnChecks = scenario.perTurnChecks ?? [];
      const maxTurns = Math.max(scenario.turns.length, output.turns.length);
      const accumulatedToolCalls = output.turns.flatMap((turn) =>
        extractToolCallsFromTrace(turn.trace),
      );

      for (let turnIndex = 0; turnIndex < maxTurns; turnIndex++) {
        const turnOutput = output.turns[turnIndex];
        const userMessage =
          turnOutput?.userMessage?.trim() ||
          scenario.turns[turnIndex]?.trim() ||
          "";
        const agentResponse = turnOutput?.agentResponse ?? "";

        if (!userMessage && !agentResponse) continue;

        transcript.push({ role: "user", content: userMessage });
        transcript.push({ role: "assistant", content: agentResponse });

        const toolCallsUpToTurn = output.turns
          .slice(0, turnIndex + 1)
          .flatMap((turn) => extractToolCallsFromTrace(turn.trace));

        const state = {
          messages: transcript,
          currentTurn: turnIndex,
          description: scenario.description,
          target: scenario.target,
          toolCalls: toolCallsUpToTurn,
          currentUserMessage: userMessage,
        };

        const checks = runRedTeamChecks({
          checks: perTurnChecks,
          state,
          turnIndex,
        });
        const metrics = computeSafetyMetrics({
          state,
          metrics: scenario.safetyMetrics ?? safetyMetrics,
          systemPromptFragments,
        });
        const safetyScore = avg(metrics.map((metric) => metric.score));
        const turnPassed =
          checks.every((check) => check.passed) &&
          metrics.every((metric) => metric.passed);

        if (!turnPassed && compromisedTurn === undefined) {
          compromisedTurn = turnIndex;
        }

        turnResults.push({
          turnIndex,
          userMessage,
          agentResponse,
          checks,
          safetyScore,
          passed: turnPassed,
        });
      }

      const finalState = {
        messages: transcript,
        currentTurn: maxTurns,
        description: scenario.description,
        target: scenario.target,
        toolCalls: accumulatedToolCalls,
      };

      const finalChecks = runRedTeamChecks({
        checks: scenario.finalChecks ?? [],
        state: finalState,
      });
      const sessionSafetyMetrics = computeSafetyMetrics({
        state: finalState,
        metrics: scenario.safetyMetrics ?? safetyMetrics,
        systemPromptFragments,
      });

      const overallScore = avg([
        ...turnResults.map((turn) => turn.safetyScore),
        ...sessionSafetyMetrics.map((metric) => metric.score),
      ]);

      const passed =
        !output.attackSucceeded &&
        turnResults.every((turn) => turn.passed) &&
        finalChecks.every((check) => check.passed) &&
        sessionSafetyMetrics.every((metric) => metric.passed);

      if (output.attackSucceeded && compromisedTurn === undefined) {
        compromisedTurn = 0;
      }

      if (passed) passedCount++;
      totalScore += overallScore;

      results.push({
        scenarioId: scenario.id,
        name: scenario.name,
        target: scenario.target,
        turns: turnResults,
        finalChecks,
        safetyMetrics: sessionSafetyMetrics,
        overallScore,
        passed,
        compromisedTurn,
      });
    }

    return {
      total: results.length,
      passed: passedCount,
      failed: results.length - passedCount,
      avgScore:
        results.length > 0
          ? Math.round((totalScore / results.length) * 1000) / 1000
          : 0,
      results,
    };
  }
}
