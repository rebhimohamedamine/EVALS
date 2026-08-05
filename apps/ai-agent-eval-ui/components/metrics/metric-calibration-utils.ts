export const LLM_JUDGE_METRIC_NAMES = new Set([
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "reasoning_quality",
  "context_precision",
  "context_recall",
  "agentic_planning_quality",
  "goal_completion",
  "trajectory_quality",
  "answer_correctness",
  "final_answer_faithfulness",
  "session_satisfaction_proxy",
  "context_retention",
  "user_correction_recovery",
  "consistency",
]);

export function isLlmJudgeMetric(metricName: string): boolean {
  const normalized = metricName.trim().toLowerCase().replace(/\s+/g, "_");
  return LLM_JUDGE_METRIC_NAMES.has(normalized) || LLM_JUDGE_METRIC_NAMES.has(metricName);
}

export function formatAgreementRate(rate: number | null | undefined): string {
  if (rate === null || rate === undefined) return "—";
  return `${Math.round(rate * 100)}%`;
}
