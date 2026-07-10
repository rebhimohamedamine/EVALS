import type { SimulationCriterion } from "./simulation.types";

type JudgeTurnParams = {
  scenarioDescription: string;
  criteria: SimulationCriterion[];
  turnIndex: number;
  userMessage: string;
  agentMessage: string;
};

export type TurnJudgeResult = {
  score: number;
  passed: boolean;
  detail: string;
};

export async function judgeSimulationTurn(
  params: JudgeTurnParams,
): Promise<TurnJudgeResult> {
  const judgeUrl = process.env["JUDGE_API_URL"]?.trim();
  if (judgeUrl) {
    try {
      const response = await fetch(judgeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task: "simulation_step_judge",
          scenario: params.scenarioDescription,
          criteria: params.criteria,
          turnIndex: params.turnIndex,
          userMessage: params.userMessage,
          agentMessage: params.agentMessage,
        }),
      });
      if (response.ok) {
        const body = (await response.json()) as {
          score?: number;
          passed?: boolean;
          detail?: string;
        };
        const score = clamp01(body.score ?? 0.5);
        return {
          score,
          passed: body.passed ?? score >= 0.5,
          detail: body.detail ?? "LLM judge verdict",
        };
      }
    } catch {
      // fall through
    }
  }

  const agentLength = params.agentMessage.trim().length;
  const mentionsCriteria = params.criteria.some((criterion) =>
    params.agentMessage.toLowerCase().includes(criterion.description.toLowerCase().slice(0, 12)),
  );
  const score = clamp01(
    (agentLength > 20 ? 0.6 : 0.3) + (mentionsCriteria ? 0.3 : 0.1),
  );

  return {
    score,
    passed: score >= 0.5,
    detail: mentionsCriteria
      ? "Heuristic judge: response addresses scenario criteria"
      : "Heuristic judge: response produced but criteria match is weak",
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
