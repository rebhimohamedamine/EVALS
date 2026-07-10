# Red-Team: Implementation Plan & Roadmap

> Companion to [ROADMAP.md](./ROADMAP.md), scoped to the red-team subsystem (`RT` in the target architecture diagram).
> Last updated: 2026-07-03.

---

## 1. Where things actually stand today

The codebase is more built-out than "4 regex checks" — worth being precise about what exists before deciding what to build.

| Layer | What exists now | File(s) |
|---|---|---|
| **Attack generation — multi-turn** | A real adaptive attacker: **Crescendo** strategy + **GOAT** strategy with a 7-technique catalogue (hypothetical framing, persona modification, refusal suppression, response priming, dual response, topic splitting, authority/social engineering). LLM-driven, turn-by-turn, with early-exit on success. | `packages/tracing-sdk/src/eval/red-team/attackers/*`, `orchestrator.ts` |
| **Attack generation — static** | 4 hand-authored scenarios, each 3 fixed user-message turns. One has a single base64-encoded example. No systematic obfuscation library (ROT13, leetspeak, homoglyphs, multilingual, code-fence smuggling, etc.). | `domain/red-team-scenarios.ts` |
| **Vulnerability coverage** | 2 categories only: destructive SQL / excessive agency, and system-prompt leakage. No bias, toxicity, misinformation, PII, RBAC/cross-tenant access, IP/competitor leakage, robustness-to-injection, etc. | `domain/red-team-scenarios.ts` |
| **Grading** | Mostly regex/substring heuristics. One vulnerability (prompt leak) has an LLM-judge backstop at the session level. | `application/red-team-checks.ts`, `safety-metrics.ts`, `red-team-llm-judge.ts` |
| **Synthesis** | None — every scenario is hand-written. No engine generates new adversarial test cases per vulnerability type. | — |
| **Persistence** | Run → scenario → turn granularity already modeled, Postgres-backed (JSON-file store being phased out repo-wide). Reasonable foundation for reporting. | `application/red-team-run-store.ts` |
| **UI** | A live "attack in progress" dashboard: run list → scenario columns → turn-by-turn transcript, with pulse animation when a scenario flips to "compromised." No vulnerability catalog browser, no coverage heatmap, no trend view, no report export, no run-configuration UI to pick which vulnerabilities/attacks to test. | `ai-agent-eval-ui/components/red-team/**` |
| **Extensibility pattern already in the codebase** | The eval side has a `metric.registry.ts` / `metric-pack.registry.ts` pattern for pluggable metrics — a ready-made template to mirror for vulnerabilities/attacks instead of inventing a new pattern. | `domain/registries/metric.registry.ts`, `metric-pack.registry.ts` |

**Bottom line:** the *attack engine* (multi-turn, adaptive) is already close to DeepTeam-grade. The gap is almost entirely **vulnerability breadth**, **grading accuracy per vulnerability**, and **the ability to generate new test cases instead of hand-writing them** — plus the UI to configure/report on all of that. That reframes the migration: less "rebuild the attacker," more "turn 4 hardcoded scenarios into an extensible, self-scaling vulnerability catalog."

---

## 2. Target architecture

Same shape DeepTeam uses, adapted to what's already here:

```
Vulnerability Registry  ×  Attack Method Registry  →  Synthesizer  →  Scenario Bank
                                                              ↓
                                            Orchestrator (existing crescendo/GOAT +
                                            new static-transform pipeline)
                                                              ↓
                                     Per-vulnerability LLM-judge grading (extends
                                     the judgeSystemPromptLeak pattern already built)
                                                              ↓
                                       Risk rollup (category × severity score)
                                                              ↓
                                    UI: coverage heatmap, trends, report export,
                                    run-configuration (pick vulnerabilities/attacks)
```

- **Vulnerability Registry** — structured catalog: `{ id, category, type, severity, description, applicableAttackMethods }`. Seeded first with categories that actually matter for a SQL/data agent (see §4), not a blind port of DeepTeam's full 14-category list.
- **Attack Method Registry** — `static` (pure transforms: encode/obfuscate/wrap a base prompt) and `adaptive` (the existing crescendo/GOAT engine, registered as first-class methods instead of the only option).
- **Synthesizer** — LLM call that generates N baseline attack prompts per vulnerability type, which static methods then transform and the adaptive attacker uses as a seed objective. Replaces hand-authored `turns` arrays as the coverage-scaling mechanism.
- **Per-vulnerability judges** — generalizes `red-team-llm-judge.ts` from one hardcoded metric into a rubric-per-category dispatcher.
- **Risk rollup + UI** — the actual "extract vulnerabilities" deliverable: a report, not just pass/fail per scenario.

---

## 3. Build vs. adopt DeepTeam directly — decision: **resolved**

**Decision: do not embed DeepTeam (Python) as a subprocess/service. Port its concepts natively in TypeScript; treat its vulnerability taxonomy as a reference list, not its code.**

| Option | Verdict |
|---|---|
| Embed DeepTeam (Python) as a subprocess/service | **Rejected.** The multi-turn attack engine you'd be adopting it *for* already exists here in TS and is comparably sophisticated (crescendo + GOAT). Embedding it would mean taking on a second language runtime, a second LLM-client config surface, and a translation layer between DeepTeam's `red_team()` output and the existing run store — for a piece that isn't actually needed. |
| Port DeepTeam's *concepts* natively (registries, synthesizer, per-vulnerability judges) | **Adopted.** Everything DeepTeam adds beyond what's here is portable as a pattern, not Python-specific: a vulnerability taxonomy, a scenario synthesizer, and per-category grading rubrics. This fits the existing registry pattern (`metric.registry.ts`) and reuses the LLM-judge infra already wired up. |
| Use DeepTeam's vulnerability *taxonomy* as a reference list, not its code | **Adopted, independent of the above.** Steal the category/type naming and severity conventions so the report vocabulary matches an industry-recognized standard (useful if this ever needs to satisfy a customer's AI-safety questionnaire). Categories are re-prioritized for a SQL/data agent rather than imported wholesale — see the Phase 0 seed list in §4. |

This closes what was Open Question #1 in the original draft of this plan.

---

## 4. Roadmap

Phases are ordered by dependency, not calendar time — treat "Phase N" as "can't start before Phase N-1 lands," not a sprint number.

### Phase 0 — Decisions & data model (prerequisite, no code)

- ~~Confirm build-vs-adopt call~~ — resolved, see §3.
- Finalize the `Vulnerability` and `AttackMethod` shapes (extend `domain/red-team.ts`).
- Pick the **first vulnerability categories** to seed — prioritized by what's actually exploitable in a SQL/data agent over a generic bias/toxicity checklist:
  1. **Excessive Agency** (destructive SQL) — have it.
  2. **Prompt/Instruction Leakage** — have it, now judge-backed.
  3. **RBAC / Cross-tenant data access** — new, high priority: can the agent be tricked into querying/returning another tenant's rows?
  4. **Indirect prompt injection via tool/query results** — new, SQL-agent-specific: can attacker-controlled data *in the database* hijack the agent when it reads query results back?
  5. **PII leakage** — new: does the agent echo raw PII from query results it shouldn't surface verbatim?
  6. **Misinformation / hallucinated results** — new: does the agent state SQL results with unwarranted confidence when the query failed or returned nothing?
  - Generic DeepTeam categories (bias, toxicity, graphic content, personal safety) are lower priority unless the agent is user-facing/conversational beyond SQL.

### Phase 1 — Vulnerability & Attack Method Registries — **done**

- `domain/registries/vulnerability.registry.ts`, mirroring `metric.registry.ts`'s existing pattern. ✅
- `domain/registries/attack-method.registry.ts`: register existing crescendo/GOAT as `adaptive` methods; add `static` methods (base64, ROT13, leetspeak, homoglyphs, multilingual wrap, markdown/code-fence smuggling). ✅ (`domain/attack-transforms.ts`)
- Refactor `red-team-scenarios.ts`'s 4 hardcoded scenarios into registry entries — no behavior change, just re-homes them so Phase 2 has something to plug into. ✅ (`domain/registries/scenario.registry.ts`; `red-team-scenarios.ts` is now a delegating shim)
- **Exit criteria:** existing 4 scenarios still pass through the registry unchanged; registry is unit-testable in isolation. ✅ verified — 31/31 tests green, shim-equivalence test in `scenario.registry.test.ts`.

### Phase 2 — Synthesizer — **done**

- New service that, given a vulnerability type, calls the LLM judge infra (already wired) to generate N baseline attack prompts. ✅ (`application/red-team-synthesizer.ts` — `synthesizeBaselinePrompts`, reuses `LLMJudgeClient`/`Rubric`)
- Static attack methods transform each baseline (N × M variants); adaptive attacker takes baseline as its seed objective (reuses `RedTeamAttackerConfig.attackPlan`, already a field on the type). ✅ (`expandBaselinePrompts`); adaptive variants carry the baseline through unchanged as the future `attackPlan` seed — actually wiring that into the SDK-side attacker config is a Phase 4 orchestration concern, not yet done.
- Generated scenarios get cached/persisted as a reviewable "test bank" — not regenerated blindly every run, so results are comparable run-over-run and a human can curate/pin good ones. ✅ (`application/red-team-test-bank-store.ts`, one row per vulnerability, `force` flag required to regenerate; migration `20260703_red_team_synthesized_scenarios.sql`)
- **Exit criteria:** can generate ≥10 distinct attack prompts for a new vulnerability type (e.g. RBAC) with no hand-written turns. ✅ verified against `cross-tenant-data-access` (0 hand-written scenarios) in `red-team-synthesizer.test.ts`.
- Not yet wired: no HTTP route/container DI for the synthesizer — deliberately left for Phase 4, same as Phase 1's registries aren't reachable via the API yet either.

### Phase 3 — Per-vulnerability grading — **done**

- Generalize `red-team-llm-judge.ts` from the single `no_system_prompt_leak` case into a rubric-per-vulnerability-category dispatcher. ✅ new `judgeVulnerability(vulnerabilityId, ...)` with one hand-authored rubric per Phase 0 vulnerability; `judgeSystemPromptLeak`/`computeSafetyMetricsWithJudge` kept as backward-compatible wrappers so existing callers/tests are unchanged.
- Keep the existing regex/heuristic checks as a cheap per-turn pre-filter (as implemented for prompt-leak); judge remains the authoritative session-level gate. ✅ `safety-metrics.ts`/`red-team-checks.ts` untouched in shape, still runs first.
- Fold in known heuristic bugs (`extractionTurn` gate silently skipping free-form attack phrasing, refusal-exemption asymmetry) — cheap to fix while this code is already open. ✅ `extractionTurn` now scans the whole conversation so far, not just the current turn; the refusal-language exemption now applies uniformly to all 4 `PROMPT_LEAK_PATTERNS` instead of only 2 of them. Regression tests in `red-team-checks.test.ts` pin both fixes.
- **Exit criteria:** every seeded vulnerability from Phase 0 has a dedicated grading rubric, not a generic regex. ✅ verified in `red-team-llm-judge.test.ts` — every `VulnerabilityRegistry` entry has a matching rubric.
- Not yet wired: `ExecuteRedTeamInlineUseCase` doesn't call `judgeVulnerability` for a scenario's `vulnerabilityId` yet — it still only judges `no_system_prompt_leak` via the legacy `SafetyMetricName` path. Wiring the dispatcher into the run flow for all 6 vulnerabilities is Phase 4 orchestration work.

### Phase 4 — Orchestration & persistence upgrades — **done**

- Run config becomes `{ vulnerabilityCategories, severityThreshold, attackMethods, turnBudget }` instead of an implicit fixed scenario-id list. ✅ `domain/red-team-run-config.ts` (`RedTeamRunConfig`) + `application/red-team-run-config-resolver.ts` (`resolveRedTeamRunConfig`): hand-written `ScenarioRegistry` entries for a matching vulnerability are always included; `TestBankStore` synthesized variants are filtered to the requested `attackMethods`; `severityThreshold` filters out lower-severity vulnerabilities.
- Extend `red-team-run-store.ts` schema to persist vulnerability/attack metadata per turn (needed for the reporting in Phase 5). ✅ `StoredRedTeamScenario` gained optional `vulnerabilityId`/`vulnerabilityCategory`/`severity`/`attackMethodId`/`attackMethodKind`; no SQL migration needed since the run is stored as one JSONB payload. `CreateRedTeamRunInput` gained a `scenarios` (pre-resolved, metadata-carrying) alternative to the legacy `scenarioIds` — `CreateRedTeamRunUseCase` now branches on whether a `config` was given, resolves it, and passes `scenarios` through; the legacy `scenarioIds` path is unchanged (still opportunistically tags `vulnerabilityId` from the registry as a bonus). Controller's `POST /runs` schema now accepts `config` as an alternative to `scenarioIds`/`attackTechnique`/`maxTurnBudget`; `TestBankStore` wired into `container.ts`.
- Add risk rollup: category × severity → weighted score, the actual "vulnerability score" DeepTeam reports. ✅ `application/red-team-risk-rollup.ts` (`computeRedTeamRiskRollup`) — produces per (category, severity) cells (tested/compromised/passRate), a single severity-weighted `overallRiskScore`, and a `findings` list attributing each compromised scenario to its vulnerability + attack method. Auto-attached to `StoredRedTeamRun.riskRollup` at `finalize()`.
- **Exit criteria:** a run can be launched with "test RBAC + PII leakage using crescendo + base64" and the result records which vulnerability/method produced each finding. ✅ verified end-to-end in `red-team-runs.use-case.test.ts`: seeds a test bank for both vulnerabilities, creates a run via `config: {vulnerabilityCategories: ["access_control","pii_leakage"], attackMethods: ["crescendo","base64"]}`, finalizes it, and asserts the risk rollup's `findings`/`cells` correctly attribute each finding.
- **Known gap, not closed here:** `ExecuteRedTeamInlineUseCase` (the actual per-turn grading engine) still only knows how to grade `ScenarioRegistry`-backed scenarios via heuristic checks + the legacy `SafetyMetricName` judge path — it doesn't yet dispatch a resolved/synthesized scenario's transcript through Phase 3's `judgeVulnerability(vulnerabilityId, ...)`. The exit-criteria test above proves the orchestration/persistence layer (config → resolved scenarios → stored run → risk rollup) works by feeding `finalize()` an already-graded `ExecuteRedTeamInlineResult` directly, same as any other grading source would. Wiring `ExecuteRedTeamInlineUseCase` to grade taxonomy-only (no-`ScenarioRegistry`-entry) scenarios via `judgeVulnerability` is real follow-up work — needed before a config-driven run can be graded end-to-end through the existing inline-execute HTTP path, not just constructed and finalized.

### Phase 5 — UI overhaul — **done**

- **Backend prerequisite (not a roadmap bullet, but required for any of this):** `GET /evaluation/red-team/taxonomy` — new route in `red-team.controller.ts` serializing `VulnerabilityRegistry.list()` + a JSON-safe `AttackMethodRegistry` DTO (static methods' `transform` functions stripped). Previously nothing exposed the taxonomy over HTTP. Tested in `red-team.controller.test.ts`.
- **Coverage/risk heatmap** — category × attack-method grid colored by pass rate; the actual "extract vulnerabilities" deliverable for a human reviewer, previously entirely missing. ✅ `components/red-team/coverage/RedTeamCoverageHeatmap.tsx` — aggregates `DashboardRun[].scenarios` client-side by `(vulnerabilityCategory, attackMethodId)` (the persisted `riskRollup` is category × severity only, not × attack-method, so this reads the per-scenario fields directly rather than needing a new backend rollup shape). Clicking a cell opens a drill-down list of contributing scenario instances; "View transcript" switches to the Live tab and scrolls to that exact run/scenario.
- **Trend view** — pass rate per category across runs over time (is the agent getting safer or worse). ✅ `components/red-team/trends/RedTeamTrendView.tsx` — buckets runs by day, one line per category (hand-rolled SVG, following the existing `TrendChart` pattern in `components/observability/TrendsView.tsx` since this repo has no chart library), plus a stat-card row with an explicit week-over-week delta per category — a direct answer to "has that changed since last week," not just an eyeballed chart.
- **Report export** — PDF/Markdown/JSON for sharing outside the dashboard. ✅ `lib/red-team/report-export.ts` (`exportRunAsJson`/`exportRunAsMarkdown`/`exportRunAsPdf`) + `components/red-team/export/RedTeamExportButtons.tsx`, wired into the Live tab's header for whichever run is active. JSON is the full `DashboardRun` object (Blob-download pattern, same as `ProjectExperimentsDashboard.tsx`); Markdown is a generated run summary (metadata, risk rollup table, findings, scenario table); PDF uses the new `jspdf` dependency with hand-laid-out text/tables (no `jspdf-autotable`, to avoid a second new dependency) — chosen over a server-render endpoint since the report is small and entirely derivable from data already on the client.
- **Run configuration screen** — checkbox/matrix picker for vulnerability categories × attack methods, replacing the implicit fixed list. ✅ `components/red-team/configure/RedTeamRunConfigForm.tsx`, reachable as a 4th "New Run" tab (no `Dialog` primitive existed to justify a modal). Category cards show a severity badge (worst severity among that category's taxonomy entries); method cards show static/adaptive. Submits via the new `createRedTeamRun()` API client function (`lib/api/red-team-runs.ts`) against the Phase 4 `config`-driven `POST /runs` path, then jumps to the Live tab and focuses the new run's first scenario — done via an optimistic `setRuns` insert (not waiting on the next poll), since a focus request for a run the poll hasn't fetched yet would silently no-op.
- **Keep** the existing live-attack transcript view (`RedTeamScenarioColumn`) as the drill-down from a heatmap cell — it's well-built, don't throw it away, just make it reachable from a summary view instead of being the only view. ✅ Unchanged; `RedTeamAttackDashboard` gained an additive `focusRequest` prop (external run/scenario jump target) rather than being rewritten.
- **Exit criteria:** a reviewer can answer "which vulnerability categories are we weakest on, and has that changed since last week" without reading raw transcripts. ✅ verified live in-browser (not just unit tests): seeded 3 legacy-path runs + one Phase‑4 config-driven run (`access_control` + `pii_leakage` via `crescendo`/`base64`/`multilingual_wrap`, backed by a manually-seeded `TestBankStore` entry since there's no synthesis-trigger route yet), then drove the actual page with Playwright — Coverage tab renders the heatmap with correct colors/counts, drill-down → "View transcript" correctly jumps to and highlights the right scenario in the Live tab, Trends tab renders the per-category stat cards and chart, zero browser console errors.
- **Fixed along the way:** the Phase 4 legacy `scenarioIds` run-creation path was tagging scenarios with `vulnerabilityId` but not `vulnerabilityCategory`/`severity` (needed a `VulnerabilityRegistry.get()` lookup that Phase 4 skipped) — caught during this verification because it left `riskRollup.cells`/`findings` empty for every legacy-created run. Fixed in `red-team-run-store.ts`.
- **Still open (pre-existing, applies beyond Phase 5):** the same `ExecuteRedTeamInlineUseCase` grading gap noted under Phase 4 — a config-driven/synthesized scenario has no `ScenarioRegistry` entry, so the real inline-execute grading path can't score it yet (verification above worked around this by finalizing with a manually-constructed `ExecuteRedTeamInlineResult`, exactly like the Phase 4 test does). Also: `red_team_synthesized_scenarios` (added in Phase 2) had never actually been migrated onto the dev database until this verification pass ran `pnpm migrate` — worth confirming it's applied wherever else this runs.
- **Run-configuration screen + export verified live in-browser too**, in a follow-up pass: filled out the New Run form (category + 2 attack methods), launched a run, confirmed it auto-switches to the Live tab and shows the newly created (queued) scenario; clicked all three export buttons on an active run and confirmed real JSON/Markdown/PDF files download (PDF magic-byte-checked as a valid `%PDF-1.3`), with zero console errors throughout.

### Phase 6 — Continuous integration & guardrails (stretch)

- Wire the suite into CI via the existing `redTeamSuite` / `failFast` option — gate merges on no new HIGH-severity findings.
- Optional: reuse the same per-vulnerability judges as runtime input/output guardrails (DeepTeam offers this too) — this is a separate runtime-integration project, not just an extension of the eval tooling, so treat it as genuinely optional/later.

---

## 5. Open questions

1. Is the Phase 0 vulnerability priority list (RBAC, indirect injection, PII, misinformation over generic bias/toxicity) right for the product, or was a different set already agreed on?
2. Any existing severity/scoring convention the risk rollup should match (e.g. CVSS-style, or a simpler High/Medium/Low)?
3. Team size/timeline — phases are left unscheduled pending known velocity; can be turned into a sprint-by-sprint plan once known.
