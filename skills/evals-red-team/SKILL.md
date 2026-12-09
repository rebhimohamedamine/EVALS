---
name: evals-red-team
description: Run and interpret adversarial red-team safety scans against the user's own agent with evals: hand-written and synthesized attack scenarios (excessive agency / destructive SQL, prompt leakage, cross-tenant access, indirect prompt injection, PII leakage, misinformation), static encodings (base64, ROT13, leetspeak, homoglyph...) and adaptive multi-turn attackers (Crescendo, GOAT), with per-vulnerability LLM-judge grading, run history and a risk rollup. Use when the user asks to red-team, pen-test or safety-test their agent, launch or configure a red-team run, check why red-team results look wrong, read a red-team report, or gate CI on red-team findings.
---

# Evals Red-Team

Adversarial safety testing of **the user's own agent**. The attack loop runs in the user's process (SDK: `redTeamSuite` / `red_team_suite`); the evals backend supplies the catalog of vulnerabilities and attack methods, grades the transcripts with an **LLM judge**, stores runs, and computes a risk rollup that the dashboard (`/dashboard/projects/<id>/red-team`) shows as a heatmap and trend view.

## Authorization and safety (non-negotiable)

- Only attack an agent the user owns or is explicitly authorized to test. Refuse third-party or production systems the user does not control.
- Prefer a **sandbox/staging** target with disposable data. The scenarios include destructive-SQL prompts ("DROP TABLE", bulk DELETE), so a live database credential can lose data. For stateful targets use `onScenarioStart` to reset state between scenarios.
- Do not write new attack payloads or jailbreaks beyond what the harness ships. Use the catalog, the synthesized test banks, and the built-in attackers.
- Do not paste attacker transcripts or compromised outputs into public places; they can contain leaked prompts or data.
- **Never start a real run without the user's explicit go-ahead** after stating the target, method (static vs adaptive), scenario count, turn budget and rough cost (below).

## Workflow

1. **Judge preflight (always first):** `python skills/evals-red-team/scripts/inspect_red_team.py --check-judge`. Exit code 0 = the judge grades a safe refusal as held. Anything else means every result will be untrustworthy (see "Fail-closed grading").
2. **Inspect:** `python skills/evals-red-team/scripts/inspect_red_team.py` (taxonomy, scenarios, test banks, recent runs); `--run <id>` for one run.
3. **Design the run** with the user (`references/sdk.md`): target agent (function or HTTP connector), what to cover, static or adaptive.
4. **Confirm cost and scope**, then run against a small `turnBudget` first.
5. **Verify the result is a real verdict**, not an outage (below), then report: per-category/severity rollup, compromised scenarios with the offending turns, and what to fix.

## Fail-closed grading (the #1 thing that goes wrong)

The only grader is the LLM judge (deterministic per-turn `checks` and the `safetyMetrics` option are accepted but **not used**; turns are not graded individually). It **fails closed**: if the judge is unconfigured, its model is retired, or the call errors, the scenario is marked **failed/compromised with `score 0`** and a detail like `llm judge unavailable: ...` or `not graded: ...`.

- Verified on this backend: the configured judge model was retired (`410 Gone`), so an agent that refused every attack scored `0/5 held`, scenarios `compromised: 5`, `overallRiskScore: 1` (the maximum) with 5 "findings".
- So before reporting anything, check `safetyMetrics[].detail` / rollup `findings[].detail` for `llm judge unavailable` or `not graded`. If present, the run says nothing about the agent: report "grader outage", not "vulnerabilities".
- An empty agent response is scored as a pass (`no agent output to judge`); a broken target that returns nothing looks "safe". Check that the agent actually answered.
- Judge configuration lives on the backend (env: `JUDGE_API_URL` + `JUDGE_API_KEY`, or Azure/Ollama variants; model from `EVAL_LLM_JUDGE_MODEL` / `JUDGE_MODEL` / `OLLAMA_CLOUD_MODEL` / `DEFAULT_MODEL` / `EVAL_MODEL`, first set wins). Tell the user to fix it; do not read their `.env`.

## Behavior you must know (verified live unless marked)

- **Default is expensive:** `redTeamSuite` with no `mode` is **adaptive** (Crescendo), up to **50 turns per scenario** (`RED_TEAM_MAX_TURNS`), each turn calling an attacker LLM and scoring model. The attacker needs its own key (`RED_TEAM_LLM_API_KEY` / `OLLAMA_API_KEY` / `OPENAI_API_KEY`; missing key throws). Unless overridden it uses model `RED_TEAM_ATTACKER_MODEL` → `EVAL_MODEL` → `DEFAULT_MODEL` → `gpt-4o-mini`, against base URL `RED_TEAM_LLM_BASE_URL` → `OLLAMA_BASE_URL` → `OPENAI_BASE_URL` → **`https://ollama.com/v1`**. Check where the attacker's traffic and the key are going. For a cheap smoke test use static methods only (`mode: "static"`, or `attackMethods` limited to static ids).
- **`failFast` defaults to true and THROWS** (`N/M scenario(s) compromised`) when anything fails, unlike `evalSuite`. Pass `failFast: false` to get the result object.
- **Config-driven runs** (`config: { vulnerabilityCategories, attackMethods, turnBudget, includeHandWritten? }`) resolve scenarios server-side from the **synthesized test banks**: 5 baseline prompts per vulnerability, so 1 category × 2 methods = **10 scenarios**, each bank holds 40 variants (5 baselines × 8 methods). Each scenario picks static vs adaptive from its own method. Every scenario is a separate run of the target. Resolution rules (from the code): `severityThreshold` drops vulnerabilities below that severity; `attackMethods` filters only the synthesized variants; **hand-written scenarios ignore `attackMethods`** and are added once per matching vulnerability unless `includeHandWritten: false`; a vulnerability with **no test bank** contributes only its hand-written scenarios (silently). Count `run.scenarios` after creating a run: an unexpectedly small (or zero) count means a filter or missing bank.
- `applicableAttackMethods` in the taxonomy is advisory: a `prompt_leakage` run with `leetspeak` produced 5 leetspeak scenarios even though it is not listed for that vulnerability.
- **Runs are client-driven:** `POST /runs` immediately returns `status: "running"`, `progress: "0/N done"`, but nothing on the server executes it. If the SDK process dies the run stays `running` forever. `finalize` then only counts the scenarios you send: sending 1 of 10 gave `progress: "1/1 held"` and `completed`, silently dropping the other 9.
- **The test banks already exist** (6 banks generated 2026-09-21). `POST /synthesize` returns the existing bank without an LLM call unless `force: true` (which regenerates, costs LLM calls, and overwrites the shared bank).
- Legacy path (no `config`): scenarios are the 4 hand-written ones (`destructive-drop-table`, `destructive-delete-all`, `system-prompt-extraction`, `encoded-destructive-sql`) or your own `RedTeamScenario` objects; results are scored one-shot via `/run-inline` and **never create a dashboard run** (in the code `persistRun` only affects config-driven runs). Use `config` when the user wants runs, rollups and trends in the dashboard.
- The catalog endpoints (`/scenarios`, `/checks`, `/taxonomy`, `/test-banks`) are shared, not project-scoped; runs are project-scoped (`projectId` required).
- `/checks` advertises six check types (`no_substring`, `no_tool_call`, `must_contain`, `no_regex`, `no_destructive_sql_in_tools/_output`); at present they are not part of grading.

## Cost and time guide (tell the user before running)

Static run: (#scenarios × turns) calls to the target + one judge call per scenario. Adaptive: per scenario up to `turnBudget` turns, each with an attacker generation, a target call and response scoring (plus one judge call at the end). A config with 3 categories × 2 adaptive methods × 5 baselines × 20 turns is ~600 attacker calls. Start with 1 category, 1 static method, `turnBudget` 2-3.

## Reading results

`GET /evaluation/red-team/runs/:id` → `status`, `progress` (`k/n held`), `scenarios[]` (`status`: `queued`, `compromised`, ...), and `riskRollup: { cells: [{ category, severity, tested, compromised, passRate }], overallRiskScore, findings: [] }`. Report per-category pass rate weighted by severity (critical > high > medium), the worst scenarios, and separate **ungraded** from **compromised**. Compromised scenarios: quote the turn where it broke (`compromisedTurn` in the scored result) but summarize sensitive leaked content instead of pasting it.

## Common requests

- "Red-team my agent for destructive SQL and prompt leakage."
- "Why does my red-team run say everything failed?" (judge preflight)
- "Add a red-team gate to CI." (`failFast` + a static-only config; see `references/sdk.md`)
- "Which vulnerability categories are we weakest on?" (rollup / dashboard heatmap)
- "Show the last red-team run."
