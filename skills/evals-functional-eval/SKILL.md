---
name: evals-functional-eval
description: Design and write functional evaluation files (`*.eval.ts` / `*.eval.mts`) and run them with the `evals` CLI from the `evals-cli` package (tooling/evals), producing local JSON results and an HTML report. Use when the user asks to create functional evals, check an agent's behavior against assertions without adding product tests, capture model/prompt/response/token usage per case, or generate and preview a local eval report. For scoring against backend datasets and the dashboard use evals-evaluator instead.
---

# Evals Functional Eval

A small, **standalone** test-like runner for agent behavior. You write `describe`/`it` cases, the CLI runs them, and it writes JSON results plus an HTML report into a local `evals/` folder. It does **not** talk to the evals backend: no API key, no dashboard, no datasets, no runs in the UI. To get results into the backend/dashboard, use `evalSuite` (see `evals-evaluator`) instead.

Do not add unit tests, integration tests or CI test scaffolding unless the user explicitly asks. Do not run evals if the user says not to run tests yet (a run calls the agent, which may cost money).

## Workflow

1. **Identify the behavior** to check: user-facing inputs and expected outcomes. Start with a small representative set. Separate deterministic assertions from the descriptive metadata captured by `runEval`.
2. **Locate conventions:** existing `*.eval.ts` / `*.eval.mts` files; default folder `__evals__/`. Read `references/eval-file.md` and `references/cli.md`.
3. **Check the project can run them** (this is where it usually fails, see below): `evals-cli` resolvable as an import, and `tsx` installed **in the project**.
4. **Write the cases** with `describe`, `it`, `expect`, `runEval` from `evals-cli`. Name cases by behavior.
5. **Run and report:** `evals run [path]` (exit code 1 if any case fails), then `evals report` / `evals preview`. Read `evals/eval-results-*.json` for the per-case detail and summarize failures with expected vs received.

## What you must know

- **Setup requirements (verified):**
  - `evals-cli` (`tooling/evals` in this repo) is a private workspace package that nothing else in the repo depends on, so it is **not** linked anywhere by default. The project must depend on it (workspace/file link) so `import ... from "evals-cli"` resolves and the `evals` bin exists; or invoke `node <repo>/tooling/evals/bin/evals.mjs run`.
  - `evals run` shells out to `npx tsx` **from the project's working directory**. If `tsx` is not installed in the project it fails with `'tsx' is not recognized`. Add `tsx` as a dev dependency.
  - `evals run` reads `.env.test` and `.env.evals` from the project directory (put agent/model keys there, never in eval files).
- **Exit code and noise:** any failed case makes the CLI exit 1, which is what CI wants. It then prints a Node `Command failed: npx tsx ...` stack trace after the summary; that noise is expected, the real results are the `✓ / ×` lines above it.
- **Output** goes to `<project>/evals/`: `eval-results-<timestamp>.json` (one per run), `manifest.json` (list of result files, newest first), `index.html` (the report). Add `evals/` to `.gitignore` unless the user wants results committed.
- **The assertion library is tiny:** `expect(x).toBe`, `toEqual` (deep), `toBeGreaterThan`, `toBeGreaterThanOrEqual`, `toContain` (**strings only**). There is no `toBeTruthy`, `toMatch`, `not`, `it.skip`, or hooks (`beforeEach`/`afterAll`). For anything richer, compute in the test and assert `toBe(true)`.
- **Cost figures** come from the models.dev price list, matched on the model id you pass (`"gpt-4o"` or `"openai/gpt-4o"`). Unknown model ids, or a failed lookup, give cost 0 with a warning; a case only gets a cost if it reports `usage`.
- **The HTML report needs internet to render** (loads Chart.js, Lit and fonts from CDNs).
- `AgentEvalCase` / `AgentEvalHarness` in the package are unfinished stubs (`run()` is empty); do not build on them.

## Common requests

- "Create functional evals for this agent."
- "Add eval cases, but not tests."
- "Make an eval report for this workflow."
- "Capture model output, token usage and cost per case."
- "Why did `evals run` fail to start?" (usually `tsx` or `evals-cli` resolution)
