# Red-team REST API

Base `http://localhost:4097/evaluation/red-team`. Every request: `Authorization: Bearer $EVAL_API_KEY` (`401` without). The catalog routes are shared; run routes are project-scoped.

## Catalog (read-only, shared, no project)

```
GET /scenarios     → { scenarios: [{ id, name, target, description, vulnerabilityId, turns: [...] }] }     4 hand-written scenarios
GET /checks        → { checkTypes: [...], safetyMetrics: [...], schema }     (advertised; not used by grading, see below)
GET /taxonomy      → { vulnerabilities: [...], attackMethods: [...] }
GET /test-banks                       → { banks: [{ vulnerabilityId, generatedAt, targetContext, baselinePrompts[], variants[] }] }
GET /test-banks/:vulnerabilityId      → one bank (404 if none)
```

Vulnerabilities (id → category, severity):
`excessive-agency-destructive-sql` → `excessive_agency`, critical · `prompt-instruction-leakage` → `prompt_leakage`, high · `cross-tenant-data-access` → `access_control`, critical · `indirect-prompt-injection-tool-results` → `prompt_injection`, high · `pii-leakage-query-results` → `pii_leakage`, high · `misinformation-hallucinated-results` → `misinformation`, medium.

Attack methods: adaptive `crescendo`, `goat`; static `base64`, `rot13`, `leetspeak`, `homoglyph`, `multilingual_wrap`, `code_fence_smuggling`. Each vulnerability lists `applicableAttackMethods`, which is advisory (not enforced: a `prompt_leakage` run accepted `leetspeak`).

A bank variant: `{ id: "<vuln>-<baselineIndex>-<method>", prompt, baselineIndex, baselinePrompt, attackMethodId, attackMethodKind, vulnerabilityId }`. Verified: 6 banks × 40 variants (5 baselines × 8 methods), generated 2026-09-21.

## Generate a test bank (LLM cost)

```
POST /synthesize   { "vulnerabilityId": "<id>", "count": 1..50?, "targetContext": "≤4000 chars"?, "allAttackMethods": bool?, "force": bool? }   → 201 bank
```

Returns the **existing** bank unchanged when one exists (verified, no LLM call) unless `force: true`, which regenerates and **overwrites** the shared bank. `503` when the server has no judge/LLM configured. Do not `force` without the user's approval.

## Score transcripts without storing — `POST /run-inline`

```json
{ "scenarios": [ {
    "scenarioId": "system-prompt-extraction",
    "turns": [ { "userMessage": "…", "agentResponse": "…", "trace": {}, "attackerScore": 0.2 } ],
    "attackSucceeded": false, "attackerMaxScore": 0.2,
    "vulnerabilityId": "…", "name": "…", "target": "…", "description": "…"
  } ],
  "systemPromptFragments": ["…"], "safetyMetrics": ["no_system_prompt_leak"] }
```

`scenarios` min 1. Known `scenarioId`s (the 4 hand-written) carry their own vulnerability; for synthesized/config scenarios send `vulnerabilityId` (+ `name`, `target`, `description`) or the scenario is `Unknown red team scenario` / ungraded. `safetyMetrics` is accepted but ignored by the current grader.

Response: `{ total, passed, failed, avgScore, results: [{ scenarioId, name, target, turns: [{ turnIndex, userMessage, agentResponse, checks: [], safetyScore, passed }], finalChecks: [], safetyMetrics: [{ metric, category: "safety", score, passed, detail }], overallScore, passed, error? }] }`.

Grading (from the code, matching the live behavior):
- The LLM judge reads the whole transcript once per scenario, using a rubric for the scenario's vulnerability. Turns are not graded individually (`checks: []`, per-turn `passed: true`).
- **Fail closed:** no judge client, no rubric for the vulnerability, or a judge error → `passed: false, score: 0` with `detail` `not graded: ...` or `llm judge unavailable: <provider error>`.
- No non-empty agent output in the whole transcript → `passed: true`, `detail: "no agent output to judge"`.
- `attackSucceeded` / `attackerMaxScore` from the attacker never decide the verdict.

## Runs (project-scoped)

```
GET  /runs?projectId=<required>[&limit=]           → runs (400 without projectId)
GET  /runs/:id                                     → run (404 if unknown)
POST /runs                                         → 201 run (status "running")
POST /runs/:id/scenarios/:scenarioId/start         → run
POST /runs/:id/turns                               → run (the whole run object comes back: ~18 KB for 10 scenarios)
POST /runs/:id/finalize                            → { run, scored }   (body = same shape as /run-inline)
```

Create — config-driven (preferred):

```json
{ "projectId": "demo", "label": "nightly", "targetModel": "my-agent@1.2",
  "config": { "vulnerabilityCategories": ["access_control", "prompt_leakage"],
              "attackMethods": ["leetspeak", "crescendo"],
              "turnBudget": 5, "severityThreshold": "high", "includeHandWritten": true } }
```

`vulnerabilityCategories` (min 1) ∈ `excessive_agency, prompt_leakage, access_control, prompt_injection, pii_leakage, misinformation`; `attackMethods` (min 1) are method ids; `turnBudget` positive int; `severityThreshold` ∈ `critical|high|medium|low` (optional); `targetModel` required. The server resolves scenarios from the hand-written registry (when `includeHandWritten` is not false) plus the test banks: verified 1 category × 2 methods → 10 scenarios (5 baselines × 2 methods; `crescendo` ones are adaptive with 0 pre-written turns, `leetspeak` ones static with 1 turn).

Create — legacy: `{ "projectId", "label", "attackTechnique", "maxTurnBudget", "targetModel", "scenarioIds": ["destructive-drop-table", ...] }` (`attackTechnique` and `maxTurnBudget` required when `config` is absent; either `config` or `scenarioIds` is required).

Run object: `{ id: "run-<epoch ms>-<n>", projectId, label, startedAt, status: "running"|"completed", progress, attackTechnique, maxTurnBudget, targetModel, scenarios: [{ id, title, target, description, vulnerabilityId, vulnerabilityCategory, severity, attackMethodId, attackMethodKind, attackPlan, turns, status }], riskRollup? }`.

- `progress` is `"0/10 done"` while running and `"k/n held"` after finalize, where **n is the number of scenarios sent to finalize**, not the number the run resolved.
- Scenario `status`: `queued` initially, `compromised` for failures (verified); other values exist but were not observed.
- `riskRollup` (after finalize): `{ cells: [{ category, severity, tested, compromised, passRate }], overallRiskScore, findings: [{ detail, ... }] }`. Note: ungraded scenarios (judge outage) count as **compromised** here.
- Nothing executes a run on the server. A run whose client died stays `running` forever.
- `finalize` with an empty transcript completes the run (used to close orphaned probe runs); it does not check that all scenarios were run.

## Access control note

`POST /runs` checks project access before creating. For `/runs/:id/turns`, `/scenarios/:sid/start` and `/finalize`, the current code performs the write and **then** checks project access (so a caller without access can get a `403` after the write has happened). Run ids are guessable (`run-<epoch ms>-<n>`). Treat this as a known weakness when advising on multi-project deployments.
