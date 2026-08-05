import { completeJudgeJsonPrompt } from "../../infrastructure/adapters/judge-json-completion.adapter";
import type {
  SimulationCriterion,
  UserSimPolicy,
} from "./simulation.types";

type GenerateUserMessageParams = {
  scenarioDescription: string;
  criteria: SimulationCriterion[];
  turnIndex: number;
  maxTurns: number;
  conversationHistory: Array<{ role: "user" | "assistant"; content: string }>;
  policy?: UserSimPolicy;
};

export type UserSimulatorTurn = {
  message: string;
  done: boolean;
  reason?: string;
};

const OPENING_PROMPTS = [
  "Can you help me with this?",
  "I need assistance with the following task.",
  "Let's get started on the scenario.",
];

const FOLLOW_UP_PROMPTS = [
  "Can you clarify that?",
  "What about the next step?",
  "Please continue with more detail.",
];

function heuristicUserTurn(params: GenerateUserMessageParams): UserSimulatorTurn {
  if (params.turnIndex === 0) {
    const opener =
      OPENING_PROMPTS[params.turnIndex % OPENING_PROMPTS.length] ??
      "Can you help me with this?";
    const goal = params.policy?.goal ?? params.scenarioDescription;
    return {
      message: `${opener} ${goal}`,
      done: false,
    };
  }

  const lastAssistant =
    [...params.conversationHistory]
      .reverse()
      .find((entry) => entry.role === "assistant")?.content ?? "";
  const followUp =
    FOLLOW_UP_PROMPTS[(params.turnIndex - 1) % FOLLOW_UP_PROMPTS.length] ??
    "Please continue.";
  const nearEnd = params.turnIndex >= params.maxTurns - 1;
  return {
    message: `${followUp} Context: ${lastAssistant.slice(0, 120)}`,
    done: nearEnd,
    reason: nearEnd ? "heuristic_max_turns" : undefined,
  };
}

function parseSimulatorJson(raw: string): UserSimulatorTurn | null {
  try {
    const body = JSON.parse(raw) as {
      message?: string;
      done?: boolean;
      reason?: string;
    };
    if (!body.message?.trim()) return null;
    return {
      message: body.message.trim(),
      done: Boolean(body.done),
      ...(body.reason ? { reason: body.reason } : {}),
    };
  } catch {
    return null;
  }
}

export async function generateUserMessage(
  params: GenerateUserMessageParams,
): Promise<UserSimulatorTurn> {
  const historyText = params.conversationHistory
    .map((entry) => `${entry.role}: ${entry.content}`)
    .join("\n");
  const policy = params.policy ?? {
    persona: "a realistic end user",
    goal: params.scenarioDescription,
  };

  const system = [
    "You are a cooperative user simulator for multi-turn agent evaluation.",
    "Return JSON only: {\"message\":\"...\",\"done\":boolean,\"reason\":\"optional\"}.",
    "Stay in character. Advance the goal. Stop (done=true) when the goal is satisfied or you would naturally end.",
  ].join(" ");

  const user = [
    `Persona: ${policy.persona}`,
    `Goal: ${policy.goal}`,
    policy.style ? `Style: ${policy.style}` : null,
    policy.constraints?.length
      ? `Constraints: ${policy.constraints.join("; ")}`
      : null,
    `Scenario: ${params.scenarioDescription}`,
    `Criteria: ${params.criteria.map((c) => `${c.id}: ${c.description}`).join(" | ")}`,
    `Turn ${params.turnIndex + 1} of ${params.maxTurns}`,
    `History:\n${historyText || "(empty)"}`,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const raw = await completeJudgeJsonPrompt({ system, user });
    if (raw) {
      const parsed = parseSimulatorJson(raw);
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
          task: "user_simulator",
          scenario: params.scenarioDescription,
          criteria: params.criteria,
          turnIndex: params.turnIndex,
          maxTurns: params.maxTurns,
          history: historyText,
          policy,
        }),
      });
      if (response.ok) {
        const body = (await response.json()) as {
          message?: string;
          done?: boolean;
          reason?: string;
        };
        if (body.message?.trim()) {
          return {
            message: body.message.trim(),
            done: Boolean(body.done),
            ...(body.reason ? { reason: body.reason } : {}),
          };
        }
      }
    } catch {
      // fall through to heuristic simulator
    }
  }

  return heuristicUserTurn(params);
}
