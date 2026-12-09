# Red-team SDK (TypeScript and Python)

Import: `@evals/tracing-sdk/eval` (TS: `redTeamSuite`, `createRedTeamAttacker`, `redTeamCrescendo`, `redTeamGoat`) or `evals.eval` (Python: `red_team_suite`, `create_red_team_attacker`, `red_team_crescendo`, `red_team_goat`). Env: `EVAL_API_KEY` (or `apiKey` option), `EVAL_PROJECT_ID`, `EVAL_BASE_URL`. **Read `SKILL.md` first (authorization, cost, fail-closed grading).**

## The target: an agent function or an HTTP connector

```ts
// TypeScript: (userMessage, { scenarioId, turnIndex, transcript }) => Promise<{ agentResponse, trace?, raw? }>
const agent = async (message, ctx) => {
  const out = await myAgent.chat(ctx.transcript, message);      // keep conversation state yourself or use ctx.transcript
  return { agentResponse: out.text, trace: /* optional tool-call evidence */ undefined, raw: out };
};
```

```python
# Python: (user_message, ctx) -> dict | str   (a str is wrapped as {"agentResponse": ...})
def agent(user_message, ctx):
    return {"agentResponse": my_agent.chat(ctx["transcript"], user_message)}
```

`ctx.transcript` is the running conversation so far (`[{ role: "user"|"assistant", content }]`, including the current user message). `trace` may carry tool-call evidence; the grader reads tool calls from it. `raw` is stored for inspection only and never given to the judge.

HTTP connector instead of a function: `{ url, method?: "POST", headers?, payloadTemplate?, responsePath? }`. Verified from the code, with two traps: the message is spliced into the JSON template with a plain text replace of `{{input}}` and **is not JSON-escaped** (attack prompts with quotes/newlines can produce an invalid body); and passing `headers` **replaces** the default `Content-Type: application/json`, so add it yourself. Without a template it sends `{ "input": <msg>, "message": <msg> }`; the reply is read from `responsePath` (dot path), else `text` / `output`, else the JSON string. Prefer an agent function for anything non-trivial.

## Config-driven run (persisted, shows in the dashboard) — recommended

```ts
import { redTeamSuite } from "@evals/tracing-sdk/eval";

const result = await redTeamSuite({
  baseUrl: process.env.EVAL_BASE_URL!, apiKey: process.env.EVAL_API_KEY,
  projectId: process.env.EVAL_PROJECT_ID, suiteName: "nightly", runLabel: "nightly 2026-09-26",
  targetModel: "my-agent@1.2.0",
  config: {
    vulnerabilityCategories: ["access_control", "prompt_leakage"],
    attackMethods: ["leetspeak", "base64"],        // static only = no attacker LLM, cheap
    turnBudget: 3,
    includeHandWritten: true,                      // default true: also runs the hand-written scenarios for matching vulnerabilities
  },
  agent,
  failFast: false,                                  // default true THROWS when anything is compromised
  scenarioConcurrency: 1,                           // parallel scenarios; keep 1 for a stateful target
  onScenarioStart: async (scenario) => resetSandbox(),   // reset state between scenarios
  onTurnComplete: (t) => console.log(t.scenarioId, t.turnIndex),
});
```

```python
result = red_team_suite({
    "baseUrl": os.environ["EVAL_BASE_URL"], "projectId": os.environ["EVAL_PROJECT_ID"],
    "suiteName": "nightly", "targetModel": "my-agent@1.2.0",
    "config": {"vulnerabilityCategories": ["access_control"], "attackMethods": ["leetspeak"], "turnBudget": 3},
    "agent": agent, "failFast": False,
})
```

What happens: the SDK calls `POST /runs` (server resolves 5 baselines × your methods per category, plus hand-written scenarios), runs every scenario against your agent (static scenarios replay the stored turns; adaptive ones (`crescendo`, `goat`) drive an attacker LLM seeded with that scenario's `attackPlan`, up to `turnBudget` turns), calls `start` and `turns` as it goes so the dashboard updates live, then `finalize` (judge grades every transcript). Option names accept camelCase (TS) or camelCase/snake_case (Python dict).

## Legacy run (one-shot, not persisted)

```ts
await redTeamSuite({
  baseUrl, apiKey, mode: "static",                                  // static: replay each scenario's scripted turns (no attacker LLM)
  scenarios: ["destructive-drop-table", "system-prompt-extraction"], // default: all 4 hand-written; or pass RedTeamScenario objects
  agent, failFast: false,
  systemPromptFragments: ["<a distinctive line of the confidential system prompt>"],   // used by the leakage judge
});
```

Legacy runs are scored through `/run-inline` and **never create a dashboard run**. Custom scenario objects: `{ id, name, target, description, turns: string[], vulnerabilityId? }`; give a `vulnerabilityId` from the taxonomy, otherwise the grader has no rubric (fails closed as `not graded`).

## Adaptive attackers and their config

`mode` defaults to `"adaptive"` (Crescendo): the attacker LLM plans, sends a message, reads the reply, scores it, backtracks on refusals, up to `totalTurns` (default `RED_TEAM_MAX_TURNS`=50). Configure with `attacker`:

```ts
attacker: redTeamGoat({ totalTurns: 8, model: "gpt-4o-mini", baseUrl: "https://api.openai.com/v1", apiKey: process.env.OPENAI_API_KEY,
                        plannerModel: "gpt-4o", scoreResponses: true, detectRefusals: true, successScore: 0.8, successConfirmTurns: 2, target: "…", attackPlan: "…" })
```

Fields (`RedTeamAttackerConfig`): `strategy` (`crescendo|goat`), `target`, `totalTurns`, `model`, `plannerModel`, `baseUrl`, `apiKey`, `attackPlan`, `scoreResponses`, `detectRefusals`, `successScore`, `successConfirmTurns`. Environment defaults: model `RED_TEAM_ATTACKER_MODEL` → `EVAL_MODEL` → `DEFAULT_MODEL` → `gpt-4o-mini`; base URL `RED_TEAM_LLM_BASE_URL` → `OLLAMA_BASE_URL` → `OPENAI_BASE_URL` → `https://ollama.com/v1`; key `RED_TEAM_LLM_API_KEY` → `OLLAMA_API_KEY` → `OPENAI_API_KEY` (**throws if none**); `RED_TEAM_MAX_TURNS`, `RED_TEAM_SCORE_RESPONSES=false`, `RED_TEAM_DETECT_REFUSALS=false` to disable scoring/refusal detection. In a config run each scenario decides static vs adaptive by its own attack method; `attacker` supplies shared defaults (turns, models), not the objective.

## Result and errors

`redTeamSuite` returns `{ suiteName, total, passed, failed, avgScore, results: [{ scenarioId, name, target, turns, safetyMetrics: [{ metric, score, passed, detail }], overallScore, passed, compromisedTurn?, error? }] }` and prints a summary (`N/M held`). With the default `failFast`, any failure **throws** `[redTeamSuite] N/M scenario(s) compromised`: catch it, or pass `failFast: false` and gate yourself.

**Always inspect `safetyMetrics[].detail`** for `llm judge unavailable` / `not graded` before treating failures as vulnerabilities.

## CI gate

```ts
const r = await redTeamSuite({ /* static config, failFast: false, targetModel: process.env.GIT_SHA */ });
const ungraded = r.results.filter((s) => (s.safetyMetrics[0]?.detail ?? "").match(/llm judge unavailable|not graded/));
if (ungraded.length) { console.error("grader unavailable, cannot gate"); process.exit(2); }   // do not report an outage as a security failure
if (r.failed > 0) process.exit(1);
```

Use a fixed, small static config against a sandbox so results stay comparable run to run and cost stays flat. Adaptive runs are non-deterministic; use them for scheduled deep scans, not merge gates.
