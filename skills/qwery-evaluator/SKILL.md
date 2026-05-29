---
name: qwery-evaluator
description: Configure and run qwery-eval evaluators, metrics, inline evaluation runs, trace evaluations, conversation evaluations, and custom metrics. Use when the user asks to score outputs, evaluate traces, choose metrics, run `evalSuite`, inspect evaluation results, or compare agent quality with Qwery metrics.
---

# Qwery Evaluator

Use this skill to score agent behavior with Qwery. Distinguish functional eval files from Qwery evaluation runs: this skill is about metrics and scoring.

## Workflow

1. Identify evaluation target.
   - Precomputed outputs: use inline execution.
   - Agent function over cases: use `evalSuite`.
   - Existing traces: use trace evaluation routes.
   - Multi-turn sessions: use conversation evaluation routes.

2. Choose metrics.
   - Read `references/metrics.md`.
   - Use only metrics that match the data available.
   - Prefer explicit custom metrics for business rules that built-ins cannot represent.

3. Prepare dataset and run.
   - Confirm dataset id or create one using `qwery-dataset`.
   - Start a run with metrics.
   - Execute inline outputs or agent cases.
   - Fetch run results and summarize pass rate, average score, failures, and strongest regression signals.

4. Preserve evidence.
   - Attach trace evidence when available.
   - Include actual tool calls, token usage, cost, latency, and metadata when the agent exposes them.

## Common Tasks

- "Score these outputs against ground truth."
- "Run evalSuite for this agent."
- "Evaluate this trace for correctness and tool usage."
- "Which metrics should we use for this SQL agent?"
- "Show failed eval cases and why they failed."

