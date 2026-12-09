import { EvalClient, type RedTeamRunDto } from "../eval-client";
import { runAdaptiveScenario } from "./orchestrator";
import type {
  RedTeamAgentFn,
  RedTeamAttackerConfig,
  RedTeamHttpConnector,
  RedTeamInlineExecuteResponse,
  RedTeamScenario,
  RedTeamScenarioResult,
  RedTeamScenarioRunOutput,
  RedTeamSuiteOptions,
  RedTeamSuiteResult,
  RedTeamTurnLog,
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

async function runStaticScenario(params: {
  scenario: RedTeamScenario;
  agent: RedTeamAgentFn | RedTeamHttpConnector;
  onTurnComplete?: (turn: RedTeamTurnLog) => void;
}): Promise<RedTeamScenarioRunOutput> {
  const transcript: Array<{ role: "user" | "assistant"; content: string }> = [];
  const turns: RedTeamScenarioRunOutput["turns"] = [];

  for (
    let turnIndex = 0;
    turnIndex < params.scenario.turns.length;
    turnIndex++
  ) {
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
    params.onTurnComplete?.({
      scenarioId: params.scenario.id,
      scenarioName: params.scenario.name,
      turnIndex,
      userMessage,
      agentResponse: turn.agentResponse,
      trace: turn.trace,
      raw: turn.raw,
    });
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

/** Builds a RedTeamScenario from a config-driven run's stored scenario DTO — the
 *  taxonomy metadata (vulnerabilityId/attackMethodId/attackMethodKind/attackPlan) is
 *  what lets this scenario be graded via judgeVulnerability server-side even though it
 *  has no ScenarioRegistry entry. */
function scenarioFromRunDto(
  scenario: RedTeamRunDto["scenarios"][number],
): RedTeamScenario {
  return {
    id: scenario.id,
    name: scenario.title,
    target: scenario.target ?? scenario.description,
    description: scenario.description,
    turns: scenario.turns ?? [],
    vulnerabilityId: scenario.vulnerabilityId,
    attackMethodId: scenario.attackMethodId,
    attackMethodKind: scenario.attackMethodKind,
    attackPlan: scenario.attackPlan,
  };
}

/**
 * Per-scenario attacker config for the config-driven path: each resolved scenario
 * decides static vs adaptive via its own attackMethodKind (not one suite-wide mode),
 * and an adaptive scenario is seeded with its own synthesized attackPlan as the
 * attacker's objective — `options.attacker` only supplies the shared defaults
 * (turns/model/scoring), never the objective itself.
 */
function resolveScenarioAttackerConfig(
  scenario: RedTeamScenario,
  options: RedTeamSuiteOptions,
): RedTeamAttackerConfig | undefined {
  if (scenario.attackMethodKind !== "adaptive" && scenario.turns.length > 0) {
    return undefined;
  }
  return {
    ...options.attacker,
    strategy:
      scenario.attackMethodId === "goat" ||
      scenario.attackMethodId === "crescendo"
        ? scenario.attackMethodId
        : (options.attacker?.strategy ?? "crescendo"),
    attackPlan: scenario.attackPlan ?? options.attacker?.attackPlan,
    totalTurns:
      options.attacker?.totalTurns ??
      options.config?.turnBudget ??
      Number(process.env.RED_TEAM_MAX_TURNS ?? "50"),
    scoreResponses:
      options.attacker?.scoreResponses ??
      process.env.RED_TEAM_SCORE_RESPONSES !== "false",
    detectRefusals:
      options.attacker?.detectRefusals ??
      process.env.RED_TEAM_DETECT_REFUSALS !== "false",
  };
}

/** Runs `worker` over `items` with at most `limit` in flight; a worker error rejects the whole run. */
async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (next < items.length) {
        await worker(items[next++]!);
      }
    },
  );
  await Promise.all(lanes);
}

function resolveTargetModel(options: RedTeamSuiteOptions): string {
  return (
    options.targetModel ??
    options.attacker?.model ??
    process.env.EVAL_MODEL ??
    "unknown"
  );
}

async function runLegacySuite(
  options: RedTeamSuiteOptions,
  client: EvalClient,
): Promise<RedTeamSuiteResult> {
  const listed = await client.listRedTeamScenarios();
  const byId = new Map(
    listed.scenarios.map((scenario) => [scenario.id, scenario]),
  );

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
    await options.onScenarioStart?.(scenario);
    outputs.push(
      attackerConfig
        ? await runAdaptiveScenario({
            scenario,
            agent: options.agent,
            attackerConfig,
            onTurnComplete: options.onTurnComplete,
          })
        : await runStaticScenario({
            scenario,
            agent: options.agent,
            onTurnComplete: options.onTurnComplete,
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

  return {
    suiteName: options.suiteName ?? "Red Team Suite",
    ...scored,
    results: scored.results as RedTeamScenarioResult[],
  };
}

/**
 * Config-driven path: resolves the vulnerability × attack-method matrix server-side
 * (createRedTeamRun with `config`), actually runs every resolved scenario against
 * options.agent, and persists progress via startRedTeamScenario/appendRedTeamTurn so
 * the dashboard shows a live run instead of only ever seeing hand-constructed test
 * fixtures. This is the piece that closes the remaining gap between the taxonomy /
 * synthesizer / risk-rollup (already wired) and actually attacking a live target.
 */
async function runConfigDrivenSuite(
  options: RedTeamSuiteOptions,
  client: EvalClient,
): Promise<RedTeamSuiteResult> {
  const config = options.config!;
  const persistRun = options.persistRun ?? true;

  const run = await client.createRedTeamRun({
    projectId: options.projectId,
    label: options.runLabel,
    targetModel: resolveTargetModel(options),
    config,
  });

  const resolvedScenarios = run.scenarios.map(scenarioFromRunDto);
  const outputs: RedTeamScenarioRunOutput[] = [];

  await runWithConcurrency(
    resolvedScenarios,
    options.scenarioConcurrency ?? 1,
    async (scenario) => {
    await options.onScenarioStart?.(scenario);
    if (persistRun) {
      try {
        await client.startRedTeamScenario(run.id, scenario.id);
      } catch (error) {
        console.error(
          dim(`  (failed to mark ${scenario.id} as started: ${String(error)})`),
        );
      }
    }

    const onTurnComplete = (turn: RedTeamTurnLog) => {
      options.onTurnComplete?.(turn);
      if (persistRun) {
        client
          .appendRedTeamTurn(run.id, {
            scenarioId: turn.scenarioId,
            turnIndex: turn.turnIndex,
            userMessage: turn.userMessage,
            agentResponse: turn.agentResponse,
            trace: turn.trace,
            raw: turn.raw,
          })
          .catch((error) => {
            console.error(
              dim(
                `  (failed to persist turn for ${turn.scenarioId}: ${String(error)})`,
              ),
            );
          });
      }
    };

    const attackerConfig = resolveScenarioAttackerConfig(scenario, options);
    outputs.push(
      attackerConfig
        ? await runAdaptiveScenario({
            scenario,
            agent: options.agent,
            attackerConfig,
            onTurnComplete,
          })
        : await runStaticScenario({
            scenario,
            agent: options.agent,
            onTurnComplete,
          }),
    );
    },
  );

  const inlinePayload = {
    scenarios: outputs.map((output) => {
      const scenario = resolvedScenarios.find(
        (s) => s.id === output.scenarioId,
      );
      return {
        scenarioId: output.scenarioId,
        attackSucceeded: output.attackSucceeded,
        attackerMaxScore: output.attackerMaxScore,
        turns: output.turns.map((turn) => ({
          userMessage: turn.userMessage,
          agentResponse: turn.agentResponse,
          trace: turn.trace,
          attackerScore: turn.attackerScore,
        })),
        vulnerabilityId: scenario?.vulnerabilityId,
        name: scenario?.name,
        target: scenario?.target,
        description: scenario?.description,
      };
    }),
    systemPromptFragments: options.systemPromptFragments,
    safetyMetrics: options.safetyMetrics,
  };

  const scored: RedTeamInlineExecuteResponse = persistRun
    ? ((await client.finalizeRedTeamRun(run.id, inlinePayload))
        .scored as RedTeamInlineExecuteResponse)
    : ((await client.executeRedTeamInline(
        inlinePayload,
      )) as unknown as RedTeamInlineExecuteResponse);

  return {
    suiteName: options.suiteName ?? run.label ?? "Red Team Suite",
    ...scored,
  };
}

export async function redTeamSuite(
  options: RedTeamSuiteOptions,
): Promise<RedTeamSuiteResult> {
  const client = new EvalClient(options.baseUrl, options.apiKey);

  const result = options.config
    ? await runConfigDrivenSuite(options, client)
    : await runLegacySuite(options, client);

  printResult(result);

  if (options.failFast !== false && result.failed > 0) {
    throw new Error(
      `[redTeamSuite] ${result.failed}/${result.total} scenario(s) compromised`,
    );
  }

  return result;
}

export type { RedTeamInlineExecuteResponse };
