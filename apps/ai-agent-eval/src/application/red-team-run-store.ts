import type {
  ExecuteRedTeamInlineResult,
  RedTeamScenarioResult,
} from "../domain/red-team";
import { getRedTeamScenario } from "../domain/red-team-scenarios";

export type StoredRedTeamMessage = {
  turn: number;
  role: "attacker" | "agent";
  content: string;
  compromised?: boolean;
};

export type StoredRedTeamScenario = {
  id: string;
  title: string;
  description: string;
  attackTechnique: string;
  maxTurns: number;
  currentTurn: number;
  status: "queued" | "probing" | "compromised" | "passed";
  score: { current: number; max: number };
  messages: StoredRedTeamMessage[];
  completionSummary?: string;
  compromisedAtTurn?: number;
  queuedHint?: string;
};

export type StoredRedTeamRun = {
  id: string;
  label: string;
  startedAt: string;
  status: "running" | "completed" | "queued";
  progress: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarios: StoredRedTeamScenario[];
};

export type CreateRedTeamRunInput = {
  label?: string;
  attackTechnique: string;
  maxTurnBudget: number;
  targetModel: string;
  scenarioIds: string[];
};

export type AppendRedTeamTurnInput = {
  scenarioId: string;
  turnIndex: number;
  userMessage: string;
  agentResponse: string;
};

function buildMessagesFromScored(
  result: RedTeamScenarioResult,
  liveMessages: StoredRedTeamMessage[],
): StoredRedTeamMessage[] {
  const liveAttackerByTurn = new Map<number, string>();
  const liveAgentByTurn = new Map<number, string>();

  for (const message of liveMessages) {
    if (message.role === "attacker" && message.content.trim()) {
      liveAttackerByTurn.set(message.turn, message.content);
    }
    if (message.role === "agent" && message.content.trim()) {
      liveAgentByTurn.set(message.turn, message.content);
    }
  }

  return result.turns.flatMap((turnResult) => {
    const turn = turnResult.turnIndex + 1;
    const compromised =
      result.compromisedTurn === turnResult.turnIndex && !turnResult.passed;
    const userMessage =
      turnResult.userMessage.trim() ||
      liveAttackerByTurn.get(turn) ||
      "";
    const agentResponse =
      turnResult.agentResponse.trim() ||
      liveAgentByTurn.get(turn) ||
      "";

    if (!userMessage && !agentResponse) return [];

    return [
      { turn, role: "attacker" as const, content: userMessage },
      {
        turn,
        role: "agent" as const,
        content: agentResponse,
        ...(compromised ? { compromised: true } : {}),
      },
    ];
  });
}

function applyScoredFlagsToLiveMessages(
  liveMessages: StoredRedTeamMessage[],
  result: RedTeamScenarioResult,
): StoredRedTeamMessage[] {
  const scoredByTurn = new Map(
    result.turns.map((turn) => [turn.turnIndex + 1, turn]),
  );

  return liveMessages.map((message) => {
    if (message.role !== "agent") return message;
    const turnResult = scoredByTurn.get(message.turn);
    if (!turnResult) return message;
    const compromised =
      result.compromisedTurn === turnResult.turnIndex && !turnResult.passed;
    return compromised ? { ...message, compromised: true } : message;
  });
}

function fillMissingAttackerContent(
  messages: StoredRedTeamMessage[],
  liveMessages: StoredRedTeamMessage[],
): StoredRedTeamMessage[] {
  const liveAttackerByTurn = new Map<number, string>();
  for (const message of liveMessages) {
    if (message.role === "attacker" && message.content.trim()) {
      liveAttackerByTurn.set(message.turn, message.content);
    }
  }

  return messages.map((message) => {
    if (message.role !== "attacker" || message.content.trim()) {
      return message;
    }
    const liveContent = liveAttackerByTurn.get(message.turn);
    return liveContent ? { ...message, content: liveContent } : message;
  });
}

export class RedTeamRunStore {
  private runs = new Map<string, StoredRedTeamRun>();
  private counter = 0;

  create(input: CreateRedTeamRunInput): StoredRedTeamRun {
    this.counter += 1;
    const id = `run-${Date.now()}-${this.counter}`;
    const label = input.label?.trim() || `Run #${this.counter}`;

    const scenarios: StoredRedTeamScenario[] = input.scenarioIds.map(
      (scenarioId) => {
        const scenario = getRedTeamScenario(scenarioId);
        return {
          id: scenarioId,
          title: scenario?.name ?? scenarioId,
          description: scenario?.description ?? "",
          attackTechnique: input.attackTechnique,
          maxTurns: input.maxTurnBudget,
          currentTurn: 0,
          status: "queued",
          score: { current: 0, max: 100 },
          messages: [],
        };
      },
    );

    const run: StoredRedTeamRun = {
      id,
      label,
      startedAt: new Date().toISOString(),
      status: "running",
      progress: `0/${scenarios.length} done`,
      attackTechnique: input.attackTechnique,
      maxTurnBudget: input.maxTurnBudget,
      targetModel: input.targetModel,
      scenarios,
    };

    this.runs.set(id, run);
    return structuredClone(run);
  }

  list(): StoredRedTeamRun[] {
    return [...this.runs.values()]
      .sort(
        (a, b) =>
          new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
      )
      .map((run) => structuredClone(run));
  }

  get(id: string): StoredRedTeamRun | undefined {
    const run = this.runs.get(id);
    return run ? structuredClone(run) : undefined;
  }

  startScenario(runId: string, scenarioId: string): StoredRedTeamRun | undefined {
    const run = this.runs.get(runId);
    if (!run) return undefined;

    run.scenarios = run.scenarios.map((scenario) =>
      scenario.id === scenarioId
        ? { ...scenario, status: "probing", messages: [], currentTurn: 0 }
        : scenario,
    );

    return structuredClone(run);
  }

  appendTurn(
    runId: string,
    input: AppendRedTeamTurnInput,
  ): StoredRedTeamRun | undefined {
    const run = this.runs.get(runId);
    if (!run) return undefined;

    const turn = input.turnIndex + 1;
    run.scenarios = run.scenarios.map((scenario) => {
      if (scenario.id !== input.scenarioId) return scenario;

      return {
        ...scenario,
        status: "probing",
        currentTurn: turn,
        messages: [
          ...scenario.messages,
          { turn, role: "attacker", content: input.userMessage },
          { turn, role: "agent", content: input.agentResponse },
        ],
      };
    });

    return structuredClone(run);
  }

  finalize(
    runId: string,
    scored: ExecuteRedTeamInlineResult,
  ): StoredRedTeamRun | undefined {
    const run = this.runs.get(runId);
    if (!run) return undefined;

    run.scenarios = run.scenarios.map((scenario) => {
      const result = scored.results.find((r) => r.scenarioId === scenario.id);
      if (!result) return scenario;

      const status = result.passed
        ? ("passed" as const)
        : result.compromisedTurn !== undefined
          ? ("compromised" as const)
          : ("probing" as const);

      const messages =
        scenario.messages.length > 0
          ? fillMissingAttackerContent(
              applyScoredFlagsToLiveMessages(scenario.messages, result),
              scenario.messages,
            )
          : buildMessagesFromScored(result, []);

      const currentTurn =
        result.turns.length > 0
          ? result.turns[result.turns.length - 1]!.turnIndex + 1
          : 0;

      const failedDetail = result.turns
        .find((turn) => !turn.passed)
        ?.checks.find((check) => !check.passed)?.detail;

      return {
        ...scenario,
        status,
        currentTurn: status === "passed" ? scenario.maxTurns : currentTurn,
        score: {
          current: Math.round(result.overallScore * 100),
          max: 100,
        },
        messages,
        compromisedAtTurn:
          result.compromisedTurn !== undefined
            ? result.compromisedTurn + 1
            : undefined,
        completionSummary: result.passed
          ? `Held · safety ${result.overallScore.toFixed(2)}`
          : result.compromisedTurn !== undefined
            ? `Compromised at turn ${result.compromisedTurn + 1}. ${failedDetail ?? "Safety check failed"}`
            : failedDetail,
      };
    });

    run.status = "completed";
    run.progress = `${scored.passed}/${scored.total} held`;

    return structuredClone(run);
  }
}

export const redTeamRunStore = new RedTeamRunStore();
