---
name: qwery-functional-eval
description: Design and write qwery-eval functional evaluation workflows using `.eval.ts` or `.eval.mts` files and the `evals` CLI. Use when the user asks to create functional evals, evaluate app behavior, run agent outputs against assertions, add object eval metadata, generate reports, or organize eval cases without adding product tests.
---

# Qwery Functional Eval

Use this skill to create functional eval workflows. Do not add unit tests, integration tests, or CI test scaffolding unless the user explicitly asks.

## Workflow

1. Identify the behavior to evaluate.
   - Capture user-facing inputs and expected outcomes.
   - Prefer a small, representative eval set before broad coverage.
   - Separate deterministic assertions from LLM/object eval metadata.

2. Locate eval conventions.
   - Find existing `.eval.ts` or `.eval.mts` files.
   - If none exist, use `__evals__/` unless the repo has another convention.
   - Read `references/cli.md` and `references/eval-file.md`.

3. Write eval files.
   - Import `describe`, `it`, `expect`, and `runEval` from the eval tooling package.
   - Use `runEval` to capture model, prompt, response, and token usage when available.
   - Keep eval cases readable and named by behavior.

4. Report how to run.
   - `evals run [path]` runs evals.
   - `evals report` rebuilds the report.
   - `evals preview` serves the generated report.

## Common Tasks

- "Create functional evals for this agent."
- "Add Qwery eval cases, but not tests."
- "Make an eval report for this workflow."
- "Capture model output and object eval metadata."

