# Metrics

Built-in metric groups:

## SQL

- `sql_exact_match`
- `sql_normalized_match`
- `sql_syntax_valid`
- `sql_execution_valid`
- `execution_accuracy`
- `table_retrieval_f1`
- `column_mapping_f1`
- `join_key_f1`
- `predicate_f1`
- `query_decomposition_score`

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

## Span

- `faithfulness`
- `relevance`
- `instruction_adherence`
- `tool_selection_accuracy`
- `argument_correctness`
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
- `soft_f1`
- `recovery_success`
- `cost_per_trace`
- `time_to_final_answer_ms`
- `failure_mode`
- `tool_efficiency`
- `agentic_planning_quality`
- `goal_completion`
- `trajectory_quality`
- `answer_correctness`
- `final_answer_faithfulness`

## Session

- `task_completion_rate`
- `session_satisfaction_proxy`
- `cost_per_success`
- `session_success`
- `consistency`
- `context_retention`
- `user_correction_recovery`

