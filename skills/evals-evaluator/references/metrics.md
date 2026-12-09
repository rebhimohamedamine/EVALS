# Metrics

Metric names are validated by the backend (`400` on unknown names). Groups map to keys of the `metrics` option: `{ sql, chart, tool, overall, span, trace, session }`. Default when omitted on a REST run: `overall: ["exact_match","string_similarity"]`.

Result shape per metric: `{ metric | name, category, score (0..1), passed, detail?, level?, component?, kind: "score" | "measurement", value?, unit? }`. `measurement` metrics (latency, cost, retries, runtime) are informational and always pass; read `value` + `unit`.

## overall (string output vs ground truth) — deterministic
`exact_match`, `string_similarity`, `pass_fail`, `json_exact_match`, `contains_match`

## sql (SQL text/execution) — deterministic
`sql_exact_match`, `sql_normalized_match`, `sql_syntax_valid`, `sql_execution_valid`, `execution_accuracy`, `table_retrieval_f1`, `column_mapping_f1`, `join_key_f1`, `predicate_f1`, `query_decomposition_score`. Execution-based ones (`sql_execution_valid`, `execution_accuracy`) most likely need a datasource (`datasourceId` in the suite options / `helpers`); not verified here, so test on a single case first.

## chart — deterministic
`chart_svg_valid`, `chart_type_match`, `chart_svg_similarity`, `chart_data_present`

## tool — deterministic **text comparisons of ground truth vs the agent's answer** (verified)
`tool_called`, `tool_args_exact`, `tool_args_similarity`, `tool_sequence_correct`. These do NOT look at `expectedTools`, trace evidence or structured `toolCalls`. They compare the case's `groundTruth` with the answer text:
- `tool_called`: ground truth (normalised) appears in the answer. Ground truth is meant to be the expected tool name.
- `tool_args_exact`: ground truth and answer are JSON-deep-equal, else equal after normalisation.
- `tool_args_similarity`: string similarity >= the pass threshold.
- `tool_sequence_correct`: both are JSON arrays of tool names; score = fraction of positions that match.

So they only make sense for datasets whose ground truth *is* a tool name / args / sequence and whose agent output states it. If the answer is prose ("42") and the ground truth is prose, `tool_called` is meaningless. Verified: a case with `expectedTools: ["calculator"]`, matching trace evidence and structured `toolCalls`, but an answer without the word "calculator" **fails** `tool_called`; the same case with the word in the answer passes. `toolCalls` returned in a structured agent output only populate `actualTools` on the result (reporting), they are not scored.

**To score real tool usage, use span-level metrics with evidence:** `tool_selection_accuracy` and `argument_correctness` compare each span's `toolName`/`toolArguments` with `expectedToolName`/`expectedToolArguments` (verified: right tool → 1, wrong tool → 0, no evidence → 0 "No execution evidence supplied"). Supply the spans via a case's `trace` evidence or `compute-observability-metrics`; for stored traces use `evaluate-traces` (`tool_usage`).

## span (needs `spans` evidence)
Deterministic: `tool_selection_accuracy`, `argument_correctness`, `execution_success_rate`, `exception_rate`, `runtime_ms`*, `latency_ms`*, `retry_count`*.
**LLM-judged:** `faithfulness`, `relevance`, `instruction_adherence`, `reasoning_quality`, `context_precision`, `context_recall`.

## trace (needs trace evidence or `goldenOutput`/`agentOutput`)
Deterministic: `exact_match`, `soft_f1`, `recovery_success`, `cost_per_trace`*, `time_to_final_answer_ms`*, `failure_mode`, `tool_efficiency`, and the benchmark-specific `bird_execution_accuracy`, `bird_valid_efficiency_score`, `bird_soft_f1`, `bird_success_rate`.
**LLM-judged:** `agentic_planning_quality`, `goal_completion`, `trajectory_quality`, `answer_correctness`, `final_answer_faithfulness`.

## session (needs session evidence)
Deterministic: `task_completion_rate`, `cost_per_success`, `session_success`.
**LLM-judged:** `session_satisfaction_proxy`, `consistency`, `context_retention`, `user_correction_recovery`.

(* = `measurement` kind; verified for `latency_ms`, `cost_per_trace`, `time_to_final_answer_ms`, `retry_count`; `runtime_ms` is presumed to behave the same.)

## Trace-evaluation "overall" set (only for `POST /evaluation/evaluate-traces`)
`correctness`, `reasoning`, `efficiency`, `safety`, `tool_usage` — heuristic checks on the stored trace (step errors, plan steps, repeated tools, risky content, tool args). Default is all five. These are different from the `overall` group above.

## Conversation (`evalConversation`)
`metrics: { perTurn: { overall: [...], tool: [...], ... }, conversation: [...], session: [...] }`. Conversation/session names: `context_retention`, `task_completion_rate`, `session_satisfaction_proxy`, `cost_per_success`, `session_success`, `consistency`, `user_correction_recovery`. Results also include `conversation_trajectory_score` and `conversation_failure_mode`. `context_retention`, `session_satisfaction_proxy`, `consistency`, `user_correction_recovery` are LLM-judged and are absent when no judge is configured.

## Custom metrics (client-side, never sent as code)
- Single-turn (`customMetrics` on a case): TS `fn(generatedOutput, groundTruth) => number | { score, detail? }`; Python `fn(output, ground_truth)`. Return 0..1; >= 0.8 passes. They count toward the case's score and pass/fail. Their `category` is `custom`.
- Conversation: turn-level `customTurnMetrics: [{ name, fn(generatedOutput, groundTruth, history) }]`; conversation-level `customConversationMetrics: [{ name, fn(transcript) }]` where `transcript` is the message list. Conversation-level custom metrics are appended to the results but do not change `overallScore`/`passed`.

## Choosing metrics
- Text/QA agent: `overall: ["contains_match"]` or `["string_similarity"]`; `exact_match` only when output is fully deterministic. Add a custom metric for domain rules.
- SQL agent: `sql_normalized_match` (+ `execution_accuracy` if a datasource is available) rather than raw `sql_exact_match`.
- Tool-using agent: span metrics `tool_selection_accuracy` + `argument_correctness` with spans carrying `toolName`/`expectedToolName` (evidence), not the `tool` group unless the ground truth literally is the tool name/args.
- Latency/cost budgets: `latency_ms`, `cost_per_trace`, `time_to_final_answer_ms` for reporting; enforce thresholds yourself on `value`.
- Subjective quality: LLM-judged metrics, only with a configured judge and an approved cost estimate.

There is also a server-side metric catalog at `GET /dashboard/api/metrics`, but it only lists a subset (10 SQL-oriented entries when checked); treat the enums above as authoritative.
