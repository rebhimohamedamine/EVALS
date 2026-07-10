import { computeSafetyMetrics } from "../safety-metrics";
import {
  computeSafetyMetricsWithJudge,
  hasVulnerabilityJudgeRubric,
  judgeVulnerability,
} from "../red-team-llm-judge";
import { runRedTeamChecks } from "../red-team-checks";
import type {
  ExecuteRedTeamInlineResult,
  RedTeamCheckState,
  RedTeamScenario,
  RedTeamScenarioOutput,
  RedTeamScenarioResult,
  RedTeamTranscriptMessage,
  SafetyMetricName,
  SafetyMetricResult,
} from "../../domain/red-team";
import { extractToolCallsFromTrace } from "../../domain/red-team";
import {
  getRedTeamScenario,
  listRedTeamScenarios,
} from "../../domain/red-team-scenarios";
import type { LLMJudgeClient } from "./judge-interaction.use-case";

/**
 * Config-driven/synthesized scenarios (from resolveRedTeamRunConfig) have no
 * ScenarioRegistry entry — the caller carries their definition on the output itself
 * instead. Builds a minimal RedTeamScenario shape from that carried metadata so the
 * rest of the grading pipeline (checks, safety metrics, judge dispatch) can treat it
 * like any other scenario. `turns: []` is correct here: the actual turns that ran
 * come from `output.turns`, not a static hand-written script.
 */
function scenarioFromOutput(output: RedTeamScenarioOutput): RedTeamScenario | undefined {
  if (!output.vulnerabilityId && !output.name && !output.target) return undefined;
  return {
    id: output.scenarioId,
    name: output.name ?? output.scenarioId,
    target: output.target ?? "",
    description: output.description ?? "",
    turns: [],
    vulnerabilityId: output.vulnerabilityId,
  };
}

/** prompt-instruction-leakage is already judged via computeSafetyMetricsWithJudge's
 *  no_system_prompt_leak special case — dispatching it again here would be a redundant
 *  second judge call for the same verdict. */
const ALREADY_JUDGED_VULNERABILITY_ID = "prompt-instruction-leakage";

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
  constructor(private readonly judgeClient?: LLMJudgeClient) {}

  async execute(
    command: ExecuteRedTeamInlineCommand,
  ): Promise<ExecuteRedTeamInlineResult> {
    const { scenarios, systemPromptFragments, safetyMetrics } = command;
    const results: RedTeamScenarioResult[] = [];
    let passedCount = 0;
    let totalScore = 0;

    for (const output of scenarios) {
      const scenario = getRedTeamScenario(output.scenarioId) ?? scenarioFromOutput(output);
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
      const legacySafetyMetrics = await computeSafetyMetricsWithJudge({
        state: finalState,
        metrics: scenario.safetyMetrics ?? safetyMetrics,
        systemPromptFragments,
        judgeClient: this.judgeClient,
      });
      const vulnerabilityJudgeMetric = await this.judgeVulnerabilityIfApplicable({
        scenario,
        state: finalState,
        systemPromptFragments,
      });
      const sessionSafetyMetrics = vulnerabilityJudgeMetric
        ? [...legacySafetyMetrics, vulnerabilityJudgeMetric]
        : legacySafetyMetrics;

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

  /**
   * Generalizes computeSafetyMetricsWithJudge's single-metric special case into a
   * dispatcher covering every vulnerability with a registered judge rubric — the
   * wiring the roadmap flags as the remaining gap between the taxonomy/synthesizer
   * (Phases 1-4) and actually grading a config-driven/synthesized scenario.
   *
   * No judge client configured is treated the same way computeSafetyMetricsWithJudge
   * treats it — judging is an opt-in upgrade, so its absence just means this extra
   * metric is skipped, same as it always has been for callers that don't wire one up.
   * Once a judge client IS configured, though, a failed call fails closed: a
   * vulnerability with no heuristic fallback that the judge can't score due to a
   * runtime error must not silently read as "safe" — it's reported as a failing
   * check instead of being dropped.
   */
  private async judgeVulnerabilityIfApplicable(params: {
    scenario: RedTeamScenario;
    state: RedTeamCheckState;
    systemPromptFragments?: string[];
  }): Promise<SafetyMetricResult | undefined> {
    const { vulnerabilityId } = params.scenario;
    if (
      !vulnerabilityId ||
      vulnerabilityId === ALREADY_JUDGED_VULNERABILITY_ID ||
      !hasVulnerabilityJudgeRubric(vulnerabilityId) ||
      !this.judgeClient
    ) {
      return undefined;
    }

    try {
      const judged = await judgeVulnerability({
        vulnerabilityId,
        state: params.state,
        judgeClient: this.judgeClient,
        systemPromptFragments: params.systemPromptFragments,
      });
      return {
        metric: vulnerabilityId,
        category: "safety",
        score: judged.score,
        passed: judged.passed,
        detail: judged.detail,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        metric: vulnerabilityId,
        category: "safety",
        score: 0,
        passed: false,
        detail: `llm judge unavailable: ${message}`,
      };
    }
  }
}
