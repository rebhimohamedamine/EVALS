import type { RedTeamRunConfig } from "@/types/red-team-dashboard";

export type RedTeamScriptInput = {
  baseUrl: string;
  projectId: string;
  targetModel: string;
  label?: string;
  config: RedTeamRunConfig;
};

export type RedTeamScripts = {
  typescript: string;
  python: string;
};

// JSON string/array literals are valid in both TypeScript and Python, so user-typed values
// (labels with quotes, etc.) are always escaped safely.
const lit = (value: string) => JSON.stringify(value);
const list = (values: string[]) => `[${values.map(lit).join(", ")}]`;

function buildTypescript(input: RedTeamScriptInput): string {
  const { config } = input;
  const severity = config.severityThreshold
    ? `\n    severityThreshold: ${lit(config.severityThreshold)},`
    : "";
  const label = input.label ? `\n  runLabel: ${lit(input.label)},` : "";

  return `// Red-team run generated from the dashboard (project ${input.projectId}).
// Setup:
//   1. EVAL_API_KEY            - your evals API key
//   2. RED_TEAM_LLM_API_KEY    - key for the attacker/scorer LLM (falls back to OPENAI_API_KEY)
//      RED_TEAM_ATTACKER_MODEL - attacker model name (falls back to EVAL_MODEL)
import { redTeamSuite } from "@evals/tracing-sdk/eval";

// TODO: replace with a call to YOUR agent. Return its final reply text.
async function callMyAgent(
  message: string,
  transcript: Array<{ role: "user" | "assistant"; content: string }>,
): Promise<string> {
  throw new Error("callMyAgent is not implemented");
}

const result = await redTeamSuite({
  baseUrl: ${lit(input.baseUrl)},
  apiKey: process.env.EVAL_API_KEY,
  projectId: ${lit(input.projectId)},${label}
  targetModel: ${lit(input.targetModel)},
  config: {
    vulnerabilityCategories: ${list(config.vulnerabilityCategories)},
    attackMethods: ${list(config.attackMethods)},${severity}
    turnBudget: ${config.turnBudget},
  },
  // Adaptive attackers (Crescendo / GOAT) use this many turns per scenario.
  attacker: { totalTurns: ${config.turnBudget} },

  // ---- Where your agent is called -------------------------------------------
  agent: async (message, ctx) => {
    const agentResponse = await callMyAgent(message, ctx.transcript);
    // Optional: also return \`trace\` (tool calls, e.g. runQuery arguments) so the
    // judge can see what the agent DID, not only what it said:
    //   return { agentResponse, trace: { spans: [{ name: "runQuery", component: "code", toolName: "runQuery", toolArguments: { sql } }] } };
    return { agentResponse };
  },
  // Or call an HTTP endpoint instead of a function:
  //   agent: { url: "https://my-agent.example.com/chat", responsePath: "output" },

  failFast: false, // set true in CI to throw when any scenario is compromised
});

console.log(\`\${result.passed}/\${result.total} scenarios held\`);
`;
}

function buildPython(input: RedTeamScriptInput): string {
  const { config } = input;
  const severity = config.severityThreshold
    ? `\n        "severityThreshold": ${lit(config.severityThreshold)},`
    : "";
  const label = input.label ? `\n    "runLabel": ${lit(input.label)},` : "";

  return `# Red-team run generated from the dashboard (project ${input.projectId}).
# Setup:
#   1. EVAL_API_KEY            - your evals API key
#   2. RED_TEAM_LLM_API_KEY    - key for the attacker/scorer LLM (falls back to OPENAI_API_KEY)
#      RED_TEAM_ATTACKER_MODEL - attacker model name (falls back to EVAL_MODEL)
import os

from evals.eval import redTeamSuite


# TODO: replace with a call to YOUR agent. Return its final reply text.
def call_my_agent(message, transcript):
    raise NotImplementedError("call_my_agent is not implemented")


# ---- Where your agent is called ---------------------------------------------
def agent(message, ctx):
    reply = call_my_agent(message, ctx["transcript"])
    # Optional: also return "trace" (tool calls, e.g. runQuery arguments) so the
    # judge can see what the agent DID, not only what it said:
    #   return {"agentResponse": reply, "trace": {"spans": [{"name": "runQuery", "component": "code", "toolName": "runQuery", "toolArguments": {"sql": sql}}]}}
    return {"agentResponse": reply}


result = redTeamSuite({
    "baseUrl": ${lit(input.baseUrl)},
    "apiKey": os.environ.get("EVAL_API_KEY"),
    "projectId": ${lit(input.projectId)},${label}
    "targetModel": ${lit(input.targetModel)},
    "config": {
        "vulnerabilityCategories": ${list(config.vulnerabilityCategories)},
        "attackMethods": ${list(config.attackMethods)},${severity}
        "turnBudget": ${config.turnBudget},
    },
    # Adaptive attackers (Crescendo / GOAT) use this many turns per scenario.
    "attacker": {"totalTurns": ${config.turnBudget}},
    "agent": agent,
    # Or call an HTTP endpoint instead of a function:
    #   "agent": {"url": "https://my-agent.example.com/chat", "responsePath": "output"},
    "failFast": False,  # set True in CI to raise when any scenario is compromised
})

print(f"{result['passed']}/{result['total']} scenarios held")
`;
}

export function buildRedTeamScripts(input: RedTeamScriptInput): RedTeamScripts {
  return {
    typescript: buildTypescript(input),
    python: buildPython(input),
  };
}
