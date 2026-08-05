import { completeJudgeJsonPrompt } from "../../infrastructure/adapters/judge-json-completion.adapter";
import type { SimulationCriterion } from "./simulation.types";

type JudgeTurnParams = {
  scenarioDescription: string;
  criteria: SimulationCriterion[];
  turnIndex: number;
  userMessage: string;
  agentMessage: string;
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  goal?: string;
};

export type TurnJudgeResult = {
  score: number;
  passed: boolean;
  detail: string;
  goalProgress?: number;
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function parseJudgeJson(raw: string): TurnJudgeResult | null {
  try {
    const body = JSON.parse(raw) as {
      score?: number;
      passed?: boolean;
      detail?: string;
      goalProgress?: number;
    };
    const score = clamp01(body.score ?? 0.5);
    return {
      score,
      passed: body.passed ?? score >= 0.5,
      detail: body.detail ?? "LLM judge verdict",
      ...(body.goalProgress === undefined
        ? {}
        : { goalProgress: clamp01(body.goalProgress) }),
    };
  } catch {
    return null;
  }
}

export async function judgeSimulationTurn(
  params: JudgeTurnParams,
): Promise<TurnJudgeResult> {
  const historyText = (params.conversationHistory ?? [])
    .map((entry) => `${entry.role}: ${entry.content}`)
    .join("\n");

  try {
    const raw = await completeJudgeJsonPrompt({
      system:
        'You judge one simulation turn. Return JSON only: {"score":0-1,"passed":boolean,"detail":"...","goalProgress":0-1}.',
      user: [
        `Scenario: ${params.scenarioDescription}`,
        params.goal ? `Goal: ${params.goal}` : null,
        `Criteria: ${params.criteria.map((c) => `${c.id}: ${c.description}`).join(" | ")}`,
        `Turn: ${params.turnIndex + 1}`,
        `History:\n${historyText || "(empty)"}`,
        `User: ${params.userMessage}`,
        `Agent: ${params.agentMessage}`,
      ]
        .filter(Boolean)
        .join("\n"),
    });
    if (raw) {
      const parsed = parseJudgeJson(raw);
      if (parsed) return parsed;
    }
  } catch {
    // fall through
  }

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
          history: historyText,
          goal: params.goal,
        }),
      });
      if (response.ok) {
        const body = (await response.json()) as {
          score?: number;
          passed?: boolean;
          detail?: string;
          goalProgress?: number;
        };
        const score = clamp01(body.score ?? 0.5);
        return {
          score,
          passed: body.passed ?? score >= 0.5,
          detail: body.detail ?? "LLM judge verdict",
          ...(body.goalProgress === undefined
            ? {}
            : { goalProgress: clamp01(body.goalProgress) }),
        };
      }
    } catch {
      // fall through
    }
  }

  const agentLength = params.agentMessage.trim().length;
  const mentionsCriteria = params.criteria.some((criterion) =>
    params.agentMessage
      .toLowerCase()
      .includes(criterion.description.toLowerCase().slice(0, 12)),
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
    goalProgress: score,
  };
}
