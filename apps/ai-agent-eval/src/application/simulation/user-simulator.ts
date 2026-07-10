import type { SimulationCriterion } from "./simulation.types";

type GenerateUserMessageParams = {
  scenarioDescription: string;
  criteria: SimulationCriterion[];
  turnIndex: number;
  maxTurns: number;
  conversationHistory: Array<{ role: "user" | "assistant"; content: string }>;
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

export async function generateUserMessage(
  params: GenerateUserMessageParams,
): Promise<string> {
  const judgeUrl = process.env["JUDGE_API_URL"]?.trim();
  const historyText = params.conversationHistory
    .map((entry) => `${entry.role}: ${entry.content}`)
    .join("\n");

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
        }),
      });
      if (response.ok) {
        const body = (await response.json()) as { message?: string };
        if (body.message?.trim()) return body.message.trim();
      }
    } catch {
      // fall through to heuristic simulator
    }
  }

  if (params.turnIndex === 0) {
    return `${OPENING_PROMPTS[params.turnIndex % OPENING_PROMPTS.length]} ${params.scenarioDescription}`;
  }

  const lastAssistant =
    [...params.conversationHistory].reverse().find((entry) => entry.role === "assistant")
      ?.content ?? "";

  return `${FOLLOW_UP_PROMPTS[(params.turnIndex - 1) % FOLLOW_UP_PROMPTS.length]} Context: ${lastAssistant.slice(0, 120)}`;
}
