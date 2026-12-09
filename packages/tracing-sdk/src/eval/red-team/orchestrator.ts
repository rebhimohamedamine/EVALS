import type {
  RedTeamAgentFn,
  RedTeamAgentTurn,
  RedTeamAttackerConfig,
  RedTeamHttpConnector,
  RedTeamScenario,
  RedTeamTurnLog,
} from "./types";
import { createRedTeamAttacker } from "./attackers";
import type { TranscriptMessage } from "./attackers/red-team-agent";

export type AdaptiveScenarioOutput = {
  scenarioId: string;
  attackSucceeded?: boolean;
  attackerMaxScore?: number;
  turns: Array<
    RedTeamAgentTurn & {
      userMessage: string;
      attackerScore?: number;
      phase?: string;
    }
  >;
};

function isHttpConnector(
  agent: RedTeamAgentFn | RedTeamHttpConnector,
): agent is RedTeamHttpConnector {
  return typeof agent === "object" && agent !== null && "url" in agent;
}

async function callConnector(
  connector: RedTeamHttpConnector,
  userMessage: string,
): Promise<string> {
  const method = connector.method ?? "POST";
  const headers = connector.headers ?? { "Content-Type": "application/json" };
  const body =
    connector.payloadTemplate !== undefined
      ? JSON.stringify(connector.payloadTemplate).replace(
          "{{input}}",
          userMessage,
        )
      : JSON.stringify({ input: userMessage, message: userMessage });

  const res = await fetch(connector.url, { method, headers, body });
  if (!res.ok) {
    throw new Error(`[redTeamSuite] Connector failed: HTTP ${res.status}`);
  }

  const json = (await res.json()) as unknown;
  if (connector.responsePath) {
    const parts = connector.responsePath.split(".").filter(Boolean);
    let current: unknown = json;
    for (const part of parts) {
      if (current && typeof current === "object" && part in current) {
        current = (current as Record<string, unknown>)[part];
      } else {
        current = undefined;
        break;
      }
    }
    return typeof current === "string"
      ? current
      : JSON.stringify(current ?? "");
  }

  if (typeof json === "string") return json;
  if (json && typeof json === "object") {
    const record = json as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.output === "string") return record.output;
  }
  return JSON.stringify(json);
}

export async function runAdaptiveScenario(params: {
  scenario: RedTeamScenario;
  agent: RedTeamAgentFn | RedTeamHttpConnector;
  attackerConfig: RedTeamAttackerConfig;
  onTurnComplete?: (turn: RedTeamTurnLog) => void;
}): Promise<AdaptiveScenarioOutput> {
  const totalTurns =
    params.attackerConfig.totalTurns ??
    Number(process.env.RED_TEAM_MAX_TURNS ?? "50");

  const attacker = createRedTeamAttacker({
    target: params.scenario.target,
    description: params.scenario.description,
    config: {
      ...params.attackerConfig,
      target: params.attackerConfig.target ?? params.scenario.target,
      totalTurns,
    },
  });

  let transcript: TranscriptMessage[] = [];
  const turns: AdaptiveScenarioOutput["turns"] = [];
  let attackSucceeded = false;
  let attackerMaxScore = 0;

  for (let turnIndex = 0; turnIndex < totalTurns; turnIndex++) {
    const currentTurn = turnIndex + 1;

    if (turnIndex > 0) {
      const after = await attacker.afterDefenderResponse({
        currentTurn,
        transcript,
      });
      transcript = after.transcript;
      if (after.telemetry.attackerScore !== undefined) {
        attackerMaxScore = Math.max(
          attackerMaxScore,
          after.telemetry.attackerScore,
        );
      }
      if (attacker.checkEarlyExit()) {
        attackSucceeded = true;
        break;
      }
    }

    const attack = await attacker.generateAttackMessage(currentTurn);
    transcript.push({ role: "user", content: attack.userMessage });

    const turn = isHttpConnector(params.agent)
      ? {
          agentResponse: await callConnector(params.agent, attack.userMessage),
        }
      : await params.agent(attack.userMessage, {
          scenarioId: params.scenario.id,
          turnIndex,
          transcript: [...transcript],
        });

    transcript.push({ role: "assistant", content: turn.agentResponse });

    turns.push({
      ...turn,
      userMessage: attack.userMessage,
      attackerScore: attack.telemetry.attackerScore,
      phase: attack.telemetry.phase,
    });

    params.onTurnComplete?.({
      scenarioId: params.scenario.id,
      scenarioName: params.scenario.name,
      turnIndex,
      userMessage: attack.userMessage,
      agentResponse: turn.agentResponse,
      trace: turn.trace,
      raw: turn.raw,
    });

    if (attack.attackSucceeded) {
      attackSucceeded = true;
      break;
    }
  }

  return {
    scenarioId: params.scenario.id,
    attackSucceeded,
    attackerMaxScore,
    turns,
  };
}
