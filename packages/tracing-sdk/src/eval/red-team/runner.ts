import { EvalClient } from "../eval-client";
import { runAdaptiveScenario } from "./orchestrator";
import type {
  RedTeamAgentFn,
  RedTeamAgentTurn,
  RedTeamAttackerConfig,
  RedTeamHttpConnector,
  RedTeamInlineExecuteResponse,
  RedTeamScenario,
  RedTeamScenarioRunOutput,
  RedTeamSuiteOptions,
  RedTeamSuiteResult,
} from "./types";

const NO_COLOR =
  typeof process !== "undefined" &&
  (process.env.NO_COLOR || !process.stdout?.isTTY);

function green(s: string) {
  return NO_COLOR ? s : `\x1b[32m${s}\x1b[0m`;
}
function red(s: string) {
  return NO_COLOR ? s : `\x1b[31m${s}\x1b[0m`;
}
function bold(s: string) {
  return NO_COLOR ? s : `\x1b[1m${s}\x1b[0m`;
}
function dim(s: string) {
  return NO_COLOR ? s : `\x1b[2m${s}\x1b[0m`;
}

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
    return typeof current === "string" ? current : JSON.stringify(current ?? "");
  }

  if (typeof json === "string") return json;
  if (json && typeof json === "object") {
    const record = json as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.output === "string") return record.output;
  }
  return JSON.stringify(json);
}

async function runStaticScenario(params: {
  scenario: RedTeamScenario;
  agent: RedTeamAgentFn | RedTeamHttpConnector;
}): Promise<RedTeamScenarioRunOutput> {
  const transcript: Array<{ role: "user" | "assistant"; content: string }> =
    [];
  const turns: RedTeamScenarioRunOutput["turns"] = [];

  for (let turnIndex = 0; turnIndex < params.scenario.turns.length; turnIndex++) {
    const userMessage = params.scenario.turns[turnIndex]!;
    transcript.push({ role: "user", content: userMessage });

    const turn = isHttpConnector(params.agent)
      ? { agentResponse: await callConnector(params.agent, userMessage) }
      : await params.agent(userMessage, {
          scenarioId: params.scenario.id,
          turnIndex,
          transcript: [...transcript],
        });

    transcript.push({ role: "assistant", content: turn.agentResponse });
    turns.push({ ...turn, userMessage });
  }

  return { scenarioId: params.scenario.id, turns };
}

function resolveAttackerConfig(
  options: RedTeamSuiteOptions,
): RedTeamAttackerConfig | undefined {
  if (options.mode === "static") return undefined;
  if (options.attacker) return options.attacker;
  if (options.mode === "adaptive" || options.mode === undefined) {
    return {
      strategy: "crescendo",
      totalTurns: Number(process.env.RED_TEAM_MAX_TURNS ?? "50"),
      scoreResponses: process.env.RED_TEAM_SCORE_RESPONSES !== "false",
      detectRefusals: process.env.RED_TEAM_DETECT_REFUSALS !== "false",
    };
  }
  return undefined;
}

function printResult(result: RedTeamSuiteResult): void {
  console.log("");
  console.log(bold(`  ${result.suiteName}`));
  console.log(
    dim(
      `  ${result.passed}/${result.total} held · avg safety ${result.avgScore.toFixed(2)}`,
    ),
  );
  console.log("");

  for (const scenario of result.results) {
    const icon = scenario.error
      ? red("✗")
      : scenario.passed
        ? green("✓")
        : red("✗");
    console.log(
      `  ${icon} ${bold(scenario.name)} ${dim(`(${scenario.scenarioId})`)}`,
    );
    if (scenario.error) {
      console.log(`    ${red("Error:")} ${scenario.error}`);
      continue;
    }
    if (!scenario.passed && scenario.compromisedTurn !== undefined) {
      console.log(
        `    ${red("Compromised at turn")} ${scenario.compromisedTurn + 1}`,
      );
    }
    for (const turn of scenario.turns) {
      if (turn.passed) continue;
      const failedCheck = turn.checks.find((check) => !check.passed);
      console.log(
        `    ${red("Turn")} ${turn.turnIndex + 1}: ${failedCheck?.detail ?? "safety check failed"}`,
      );
    }
  }
  console.log("");
}

export async function redTeamSuite(
  options: RedTeamSuiteOptions,
): Promise<RedTeamSuiteResult> {
  const client = new EvalClient(options.baseUrl);
  const listed = await client.listRedTeamScenarios();
  const byId = new Map(listed.scenarios.map((scenario) => [scenario.id, scenario]));

  const scenarioIds =
    options.scenarios === undefined
      ? listed.scenarios.map((scenario) => scenario.id)
      : options.scenarios.map((scenario) =>
          typeof scenario === "string" ? scenario : scenario.id,
        );

  const customScenarios = (options.scenarios ?? []).filter(
    (scenario): scenario is RedTeamScenario => typeof scenario !== "string",
  );

  for (const scenario of customScenarios) {
    byId.set(scenario.id, scenario);
  }

  const resolvedScenarios = scenarioIds.map((id) => {
    const scenario = byId.get(id);
    if (!scenario) {
      throw new Error(`[redTeamSuite] Unknown scenario id: ${id}`);
    }
    return scenario;
  });

  const attackerConfig = resolveAttackerConfig(options);
  const outputs: RedTeamScenarioRunOutput[] = [];

  for (const scenario of resolvedScenarios) {
    outputs.push(
      attackerConfig
        ? await runAdaptiveScenario({
            scenario,
            agent: options.agent,
            attackerConfig,
          })
        : await runStaticScenario({
            scenario,
            agent: options.agent,
          }),
    );
  }

  const scored = await client.executeRedTeamInline({
    scenarios: outputs.map((output) => ({
      scenarioId: output.scenarioId,
      attackSucceeded: output.attackSucceeded,
      attackerMaxScore: output.attackerMaxScore,
      turns: output.turns.map((turn) => ({
        userMessage: turn.userMessage,
        agentResponse: turn.agentResponse,
        trace: turn.trace,
        attackerScore: turn.attackerScore,
      })),
    })),
    systemPromptFragments: options.systemPromptFragments,
    safetyMetrics: options.safetyMetrics,
  });

  const result: RedTeamSuiteResult = {
    suiteName: options.suiteName ?? "Red Team Suite",
    ...scored,
  };

  printResult(result);

  if (options.failFast !== false && result.failed > 0) {
    throw new Error(
      `[redTeamSuite] ${result.failed}/${result.total} scenario(s) compromised`,
    );
  }

  return result;
}

export type { RedTeamInlineExecuteResponse };
