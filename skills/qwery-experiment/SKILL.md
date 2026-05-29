---
name: qwery-experiment
description: Define, run, inspect, and compare qwery-eval experiments across git refs, prompt versions, model variants, agent versions, or datasets. Use when the user asks to compare before/after behavior, run repository experiments, evaluate variants, inspect experiment runs, apply guardrails, or decide whether a change improved quality.
---

# Qwery Experiment

Use this skill for controlled comparisons. Prefer existing datasets and metrics over ad hoc examples unless the user is still exploring.

## Workflow

1. Define comparison.
   - Identify baseline and candidate variants.
   - Identify dataset, primary metric, guardrails, slices, and working directory.
   - For git comparisons, read `references/git-compare.md`.

2. Check readiness.
   - Confirm the backend is running.
   - Confirm the dataset exists and has enough rows.
   - Confirm each variant can run the same eval command.

3. Run or prepare the experiment.
   - Use `experiment.gitCompare` for TypeScript-defined git compare experiments.
   - Use repository experiment API routes when orchestrating through the backend.
   - Do not mutate git branches or worktrees destructively.

4. Interpret results.
   - Summarize primary metric movement.
   - Call out guardrail regressions.
   - Include operational signals: latency, tokens, cost, failures.
   - State whether the result is conclusive based on sample size and failure modes.

## Common Tasks

- "Compare this branch against main."
- "Did prompt v2 improve success rate?"
- "Run before/after evals with guardrails."
- "Show experiment run results."
- "Which variant should we ship?"

