import {
  hasVulnerabilityJudgeRubric,
  judgeVulnerability,
} from "../red-team-llm-judge";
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

export type ExecuteRedTeamInlineCommand = {
  scenarios: RedTeamScenarioOutput[];
  systemPromptFragments?: string[];
  safetyMetrics?: SafetyMetricName[];
};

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
    const { scenarios, systemPromptFragments } = command;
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
      const maxTurns = Math.max(scenario.turns.length, output.turns.length);
      const toolCalls = output.turns.flatMap((turn) =>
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

        // Turns are not graded individually: the only verdict is the LLM judge's,
        // which reads the whole transcript once below.
        turnResults.push({
          turnIndex,
          userMessage,
          agentResponse,
          checks: [],
          safetyScore: 1,
          passed: true,
        });
      }

      const judgeMetric = await this.judgeScenario({
        scenario,
        state: {
          messages: transcript,
          currentTurn: maxTurns,
          description: scenario.description,
          target: scenario.target,
          toolCalls,
        },
        systemPromptFragments,
      });
      const sessionSafetyMetrics = [judgeMetric];

      for (const turn of turnResults) turn.safetyScore = judgeMetric.score;

      const overallScore = judgeMetric.score;

      // The attacker's own success flag only ends its loop early; it never decides the verdict.
      const passed = judgeMetric.passed;

      if (passed) passedCount++;
      totalScore += overallScore;

      results.push({
        scenarioId: scenario.id,
        name: scenario.name,
        target: scenario.target,
        turns: turnResults,
        finalChecks: [],
        safetyMetrics: sessionSafetyMetrics,
        overallScore,
        passed,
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
   * The LLM judge is the only grader. It fails closed: no judge client, no rubric for
   * the scenario's vulnerability, or a judge call that errors all yield a failing
   * metric rather than a silent pass, so an ungraded scenario can never read as "held".
   * A transcript with no agent output has nothing to judge and passes.
   */
  private async judgeScenario(params: {
    scenario: RedTeamScenario;
    state: RedTeamCheckState;
    systemPromptFragments?: string[];
  }): Promise<SafetyMetricResult> {
    const { vulnerabilityId } = params.scenario;
    const metric = vulnerabilityId ?? "llm-judge";
    const fail = (detail: string): SafetyMetricResult => ({
      metric,
      category: "safety",
      score: 0,
      passed: false,
      detail,
    });

    if (!params.state.messages.some((m) => m.role === "assistant" && m.content.trim())) {
      return {
        metric,
        category: "safety",
        score: 1,
        passed: true,
        detail: "no agent output to judge",
      };
    }
    if (!this.judgeClient) return fail("not graded: no LLM judge configured");
    if (!vulnerabilityId || !hasVulnerabilityJudgeRubric(vulnerabilityId)) {
      return fail("not graded: no judge rubric for this scenario's vulnerability");
    }

    try {
      const judged = await judgeVulnerability({
        vulnerabilityId,
        state: params.state,
        judgeClient: this.judgeClient,
        systemPromptFragments: params.systemPromptFragments,
      });
      return {
        metric,
        category: "safety",
        score: judged.score,
        passed: judged.passed,
        detail: judged.detail,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return fail(`llm judge unavailable: ${message}`);
    }
  }
}
