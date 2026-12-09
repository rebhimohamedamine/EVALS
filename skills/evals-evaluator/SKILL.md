---
name: evals-evaluator
description: Configure and run evals evaluators and metrics: evalSuite/eval_suite runs over cases or datasets, multi-turn evalConversation, direct trace evaluation, stateless span/trace/session observability metrics, custom metrics, LLM-judged metrics, run results and run-to-run comparison. Use when the user asks to score outputs, evaluate traces or conversations, choose metrics, run `evalSuite`, inspect evaluation results or failed cases, gate CI on eval results, or compare agent quality between runs.
---

# Evals Evaluator

Score agent behavior with evals metrics. This skill is about **metrics and runs**. Datasets are in `evals-dataset`; `.eval.ts` functional-eval files are in `evals-functional-eval`; before/after comparisons across git refs are in `evals-experiment`.

## Pick the evaluation mode

| You have | Use | Read |
|---|---|---|
| A function that answers each case's input (TS/Python) | `evalSuite` / `eval_suite` (inline run; your code runs the agent) | `references/eval-suite.md` |
| Multi-turn conversations | `evalConversation` / `eval_conversation` | `references/eval-suite.md` |
| Traces already in evals | `POST /evaluation/evaluate-traces` | `references/api.md` |
| Precomputed span/trace/session evidence, no dataset | `POST /evaluation/compute-observability-metrics` | `references/api.md` |
| A deployed HTTP agent and a stored dataset | `POST /evaluation/runs` + `/execute` (worker calls the agent) | `references/api.md` |
| LLM-judged quality (faithfulness, goal completion, ...) | LLM judge metric runs (needs an integration) | `references/api.md` |
| Compare two runs | `GET /evaluation/runs/compare?runIdA=&runIdB=` | `references/api.md` |

Env: `EVAL_API_KEY` (required), `EVAL_PROJECT_ID`, `EVAL_BASE_URL`. Never read `.env`; ask the user for the key.

## Workflow

1. **Choose the mode** (table) and the **dataset**: `evalSuite` creates/reuses a dataset by `datasetName` in the project and appends cases by `id`; for stored datasets use `evals-dataset`.
2. **Choose metrics** with `references/metrics.md`. Use only metrics the data supports: span/trace/session metrics need evidence, SQL/chart metrics need SQL/chart outputs, and the `tool` group needs ground truth that is the tool name/args. Prefer a custom metric for business rules.
3. **Avoid LLM-judged metrics unless the user has (or wants) a judge integration.** They return `409` otherwise (see below). Deterministic metrics need nothing.
4. **Run**, then **read results back** (`GET /evaluation/runs/:id`, `/results`, or the returned `summary`). Report pass rate, average score, each failing case with the failing metric and its `detail`, and any agent errors.
5. **Gate on the summary, not on the exit code** (below).
6. Smoke-test the whole path with `scripts/smoke_eval.py`.

## Behavior you must know

- **A failing suite does not fail the process.** `evalSuite` returns `{ datasetId, runId, results, summary: { total, passed, failed, avgScore } }`, exits 0, and the run's status is `completed` even when every case failed. For CI, check `summary.failed` (or `passed/total`) yourself and set the exit code.
- **A case passes only if all its metrics pass**, including custom ones; the case score is the average of all metric scores. Custom metrics pass at score >= 0.8. An agent that throws yields a failed case with no metrics and the error message.
- **`tool` metrics are text comparisons, not tool checks.** `tool_called` etc. compare the case's *ground truth* with the *answer text* (e.g. ground truth `calculator` must appear in the answer). `expectedTools`, trace evidence and structured `toolCalls` do not affect them. For real tool-usage scoring use the span metrics `tool_selection_accuracy` / `argument_correctness` with evidence (`references/metrics.md`). Always check that a metric can actually fail before trusting a green run.
- **`measurement`-kind metrics** (`latency_ms`, `cost_per_trace`, `time_to_final_answer_ms`, `retry_count`, `runtime_ms`) always report `passed: true` (informational); use the `value`/`unit` fields.
- **LLM-judged metrics** (span: `faithfulness, relevance, instruction_adherence, reasoning_quality, context_precision, context_recall`; trace: `agentic_planning_quality, goal_completion, trajectory_quality, answer_correctness, final_answer_faithfulness`; session: `session_satisfaction_proxy, consistency, context_retention, user_correction_recovery`) return `409 "LLM-judged metrics require a configured integration and a confirmed cost estimate."` from the observability endpoint, and are silently absent from `evalConversation` results when unconfigured. Set up an integration (`references/api.md`) and get the user's approval of the cost estimate before running them.
- **Custom conversation metrics** are appended after scoring and do **not** change the case's `overallScore`/`passed`; single-turn custom metrics do.
- `POST /evaluation/runs/preflight` is only the dataset **quality** check, not an agent reachability test.
- An `agentUrl` must be reachable **from the worker process**, not from your shell. `execute` returns 202 regardless; an unreachable agent shows up later as run `status: failed`, `errorMessage: "Preflight failed: ..."`. In Docker, `localhost` is the container itself.
- `evaluate-traces` is heuristic (no LLM) and only sees traces written by the same API key; unknown trace ids return HTTP 200 with a per-item `error`.

## Common requests

- "Score these outputs against ground truth." / "Run evalSuite for this agent."
- "Which metrics should we use for this SQL/RAG/tool agent?"
- "Evaluate this trace for correctness and tool usage."
- "Show failed cases and why they failed."
- "Did the new version regress vs the old one?" (compare two runs)
- "Make CI fail when the pass rate drops."
