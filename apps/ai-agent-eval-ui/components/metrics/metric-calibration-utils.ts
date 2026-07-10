export const LLM_JUDGE_METRIC_NAMES = new Set([
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "tool_selection_accuracy",
  "argument_correctness",
  "hallucination_rate",
  "reasoning_quality",
  "context_precision",
  "context_recall",
  "agentic_planning_quality",
  "session_satisfaction_proxy",
  "context_retention",
  "user_correction_recovery",
  "consistency",
]);

export function isLlmJudgeMetric(metricName: string): boolean {
  return LLM_JUDGE_METRIC_NAMES.has(metricName);
}

export function formatAgreementRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return "—";
  return `${Math.round(rate * 100)}%`;
}
