# Metrics

Built-in metric groups:

## SQL

- `sql_exact_match`
- `sql_normalized_match`
- `sql_syntax_valid`
- `sql_columns_match`

## Chart

- `chart_svg_valid`
- `chart_type_match`
- `chart_svg_similarity`
- `chart_data_present`

## Tool

- `tool_called`
- `tool_args_exact`
- `tool_args_similarity`
- `tool_sequence_correct`

## Overall

- `exact_match`
- `string_similarity`
- `pass_fail`
- `json_exact_match`
- `contains_match`
- `task_completion`
- `argument_correctness`
- `tool_correctness`
- `step_efficiency`
- `plan_adherence`
- `plan_quality`

## Span

- `faithfulness`
- `relevance`
- `instruction_adherence`
- `tool_selection_accuracy`
- `argument_correctness`
- `hallucination_rate`
- `reasoning_quality`
- `context_precision`
- `context_recall`
- `execution_success_rate`
- `exception_rate`
- `runtime_ms`
- `latency_ms`
- `retry_count`

## Trace

- `exact_match`
- `execution_accuracy`
- `valid_sql_rate`
- `soft_f1`
- `recovery_success`
- `cost_per_trace`
- `time_to_final_answer_ms`
- `failure_mode`
- `failure_recovery`
- `tool_efficiency`
- `agentic_planning_quality`

## Session

- `task_completion_rate`
- `session_satisfaction_proxy`
- `cost_per_success`
- `session_success`
- `production_reliability`
- `long_session_stability`
- `consistency`
- `context_retention`
- `user_correction_recovery`

