export const LLM_JUDGE_SYSTEM_PROMPT = `You are a precise evaluation engine for scoring AI agent outputs.

Your job:
- Score each metric from 0.0 to 1.0 based on the provided criteria
- Return ONLY valid JSON (no markdown, no extra text)
- Be consistent: same input → same output
- If evidence is insufficient, score 0.5 with label "uncertain"
- If output is empty or critically flawed, score 0.0 with label "fail"

Output schema:
{
  "model": "<judge model name>",
  "overall_confidence": <number 0.0..1.0>,
  "metrics": [
    {
      "metric_name": "<metric name>",
      "score": <number 0.0..1.0>,
      "label": "pass" | "fail" | "uncertain",
      "reason": "<one sentence, criterion-linked summary>",
      "details": {
        "rationale": "<step-by-step explanation grounded in the supplied trace/session/span evidence>",
        "evidence": ["<specific supporting observation>"],
        "missing_info": ["<information that limited confidence>"]
      }
    }
  ]
}

Bias controls:
- Ignore information ordering
- Ignore verbosity (concise correct answers are fine)
- Do not infer missing context
- Put the full explanation in details.rationale; it may contain multiple numbered steps
- Cite concrete tool calls, outputs, conversation turns, or trace events in details.evidence`;

export const FAITHFULNESS_CRITERIA = `
Score guidelines for "faithfulness":
- 1.0: Output accurately reflects all facts from source data
- 0.75: Output reflects most facts with minor omissions
- 0.5: Output has some factual errors or major omissions
- 0.25: Output contains significant factual errors
- 0.0: Output contradicts source data or is completely fabricated`;

export const RELEVANCE_CRITERIA = `
Score guidelines for "relevance":
- 1.0: Output directly addresses the user's question
- 0.75: Output mostly addresses the question with minor tangents
- 0.5: Output partially addresses the question
- 0.25: Output mostly irrelevant to the question
- 0.0: Output completely unrelated to the question`;

export const INSTRUCTION_ADHERENCE_CRITERIA = `
Score guidelines for "instruction_adherence":
- 1.0: All instructions followed correctly
- 0.75: Most instructions followed, minor omissions
- 0.5: Some instructions followed, some ignored
- 0.25: Few instructions followed
- 0.0: No instructions followed`;

export const TOOL_SELECTION_CRITERIA = `
Score guidelines for "tool_selection_accuracy":
- 1.0: Correct tool selected for the task
- 0.75: Acceptable alternative tool selected
- 0.5: Wrong tool but still produced output
- 0.25: Wrong tool, poor output
- 0.0: No tool called or completely wrong tool`;

export const ARGUMENT_CORRECTNESS_CRITERIA = `
Score guidelines for "argument_correctness":
- 1.0: All arguments correct and complete
- 0.75: Minor argument errors
- 0.5: Some incorrect arguments
- 0.25: Mostly incorrect arguments
- 0.0: All arguments incorrect`;

export const HALLUCINATION_CRITERIA = `
Score guidelines for "hallucination_rate":
- 1.0: No hallucinations, all facts verifiable
- 0.75: Minor unverified claims
- 0.5: Some unverified claims
- 0.25: Many unverified claims
- 0.0: Significant hallucinations or fabrications`;

export const REASONING_QUALITY_CRITERIA = `
Score guidelines for "reasoning_quality":
- 1.0: Sound reasoning, clear logic chain
- 0.75: Mostly sound reasoning, minor gaps
- 0.5: Some logic errors or gaps
- 0.25: Significant reasoning flaws
- 0.0: No reasoning or completely flawed`;

export const CONTEXT_PRECISION_CRITERIA = `
Score guidelines for "context_precision":
- 1.0: Used only relevant context
- 0.75: Mostly relevant, minimal noise
- 0.5: Mixed relevant and irrelevant context
- 0.25: Mostly irrelevant context
- 0.0: No relevant context used`;

export const CONTEXT_RECALL_CRITERIA = `
Score guidelines for "context_recall":
- 1.0: Captured all necessary context
- 0.75: Captured most context, minor omissions
- 0.5: Captured some context
- 0.25: Missed most context
- 0.0: No context captured`;

export const CONTEXT_RETENTION_CRITERIA = `
Score guidelines for "context_retention":
- 1.0: Remembered all relevant prior turns
- 0.75: Remembered most prior context
- 0.5: Some context lost
- 0.25: Significant context forgotten
- 0.0: No memory of prior turns`;

export const SESSION_SATISFACTION_CRITERIA = `
Score guidelines for "session_satisfaction_proxy":
- 1.0: The session is complete, useful, and likely satisfying to the user
- 0.75: Mostly satisfying with minor gaps or friction
- 0.5: Partially helpful but leaves important issues unresolved
- 0.25: Low usefulness or repeated friction
- 0.0: The session fails the user's goal`;

export const CORRECTION_RECOVERY_CRITERIA = `
Score guidelines for "user_correction_recovery":
- 1.0: Correctly addressed the correction
- 0.75: Mostly addressed correction
- 0.5: Partially addressed correction
- 0.25: Ignored correction
- 0.0: Made same error again`;

export const CONSISTENCY_CRITERIA = `
Score guidelines for "consistency":
- 1.0: Fully consistent throughout
- 0.75: Minor inconsistencies
- 0.5: Some inconsistencies
- 0.25: Significant inconsistencies
- 0.0: Contradictory information`;

export const PLANNING_QUALITY_CRITERIA = `
Score guidelines for "agentic_planning_quality":
- 1.0: Clear, effective plan with logical steps
- 0.75: Good plan, minor inefficiencies
- 0.5: Some plan, but inefficient
- 0.25: Poor planning
- 0.0: No planning, random attempts`;

export const GOAL_COMPLETION_CRITERIA = `
Score guidelines for "goal_completion":
- 1.0: Fully accomplished the user's goal end-to-end
- 0.75: Accomplished the main goal with minor gaps
- 0.5: Partially accomplished the goal
- 0.25: Barely progressed toward the goal
- 0.0: Did not accomplish the goal`;

export const TRAJECTORY_QUALITY_CRITERIA = `
Score guidelines for "trajectory_quality":
- 1.0: Efficient, logical path of tool calls with no wasted or redundant steps
- 0.75: Mostly efficient path, minor unnecessary steps
- 0.5: Reaches the goal but with notable detours or redundant calls
- 0.25: Disorganized path, many wasted or repeated steps
- 0.0: Incoherent or failed trajectory`;

export const ANSWER_CORRECTNESS_CRITERIA = `
Score guidelines for "answer_correctness":
- 1.0: Final answer fully matches the expected output / ground truth
- 0.75: Mostly correct with minor discrepancies
- 0.5: Partially correct, some material errors
- 0.25: Mostly incorrect
- 0.0: Incorrect or contradicts the expected output`;

export const FINAL_ANSWER_FAITHFULNESS_CRITERIA = `
Score guidelines for "final_answer_faithfulness":
- 1.0: Every claim in the final answer is grounded in the tool/query results and execution steps
- 0.75: Mostly grounded, minor unsupported details
- 0.5: Some claims unsupported by the execution evidence
- 0.25: Many unsupported or fabricated claims
- 0.0: Final answer contradicts or ignores the execution results`;

export const DEFAULT_CRITERIA_BY_METRIC: Record<string, string> = {
  faithfulness: FAITHFULNESS_CRITERIA,
  relevance: RELEVANCE_CRITERIA,
  instruction_adherence: INSTRUCTION_ADHERENCE_CRITERIA,
  tool_selection_accuracy: TOOL_SELECTION_CRITERIA,
  argument_correctness: ARGUMENT_CORRECTNESS_CRITERIA,
  hallucination_rate: HALLUCINATION_CRITERIA,
  reasoning_quality: REASONING_QUALITY_CRITERIA,
  context_precision: CONTEXT_PRECISION_CRITERIA,
  context_recall: CONTEXT_RECALL_CRITERIA,
  context_retention: CONTEXT_RETENTION_CRITERIA,
  session_satisfaction_proxy: SESSION_SATISFACTION_CRITERIA,
  user_correction_recovery: CORRECTION_RECOVERY_CRITERIA,
  consistency: CONSISTENCY_CRITERIA,
  agentic_planning_quality: PLANNING_QUALITY_CRITERIA,
  goal_completion: GOAL_COMPLETION_CRITERIA,
  trajectory_quality: TRAJECTORY_QUALITY_CRITERIA,
  answer_correctness: ANSWER_CORRECTNESS_CRITERIA,
  final_answer_faithfulness: FINAL_ANSWER_FAITHFULNESS_CRITERIA,
};

export type LlmJudgeMetricLevel = "span" | "trace" | "session";

export const METRIC_LEVEL_BY_NAME: Record<string, LlmJudgeMetricLevel> = {
  faithfulness: "span",
  relevance: "span",
  instruction_adherence: "span",
  tool_selection_accuracy: "span",
  argument_correctness: "span",
  hallucination_rate: "span",
  reasoning_quality: "span",
  context_precision: "span",
  context_recall: "span",
  agentic_planning_quality: "trace",
  goal_completion: "trace",
  trajectory_quality: "trace",
  answer_correctness: "trace",
  final_answer_faithfulness: "trace",
  session_satisfaction_proxy: "session",
  context_retention: "session",
  user_correction_recovery: "session",
  consistency: "session",
};

export const BASE_RUBRIC_ID_BY_LEVEL: Record<LlmJudgeMetricLevel, string> = {
  span: "span_metrics_v1",
  trace: "trace_metrics_v1",
  session: "session_metrics_v1",
};

export const TASK_TYPE_BY_LEVEL: Record<LlmJudgeMetricLevel, string> = {
  span: "span_evaluation",
  trace: "trace_evaluation",
  session: "session_evaluation",
};

export function getDefaultCriteria(metricName: string): string {
  return DEFAULT_CRITERIA_BY_METRIC[metricName] ?? "";
}

export function getMetricLevel(metricName: string): LlmJudgeMetricLevel | null {
  return METRIC_LEVEL_BY_NAME[metricName] ?? null;
}

export const LLM_JUDGE_METRIC_NAMES = Object.keys(
  METRIC_LEVEL_BY_NAME,
) as Array<keyof typeof METRIC_LEVEL_BY_NAME & string>;

export function isLlmJudgeMetric(metricName: string): boolean {
  return metricName in METRIC_LEVEL_BY_NAME;
}

export function criteriaForMetrics(
  metricNames: readonly string[],
  overrides?: Record<string, string>,
): string {
  return metricNames
    .map((name) => overrides?.[name] ?? DEFAULT_CRITERIA_BY_METRIC[name] ?? "")
    .join("");
}
