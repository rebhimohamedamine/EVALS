import { z } from "zod";
import { completeJudgeJsonPrompt } from "../infrastructure/adapters/judge-json-completion.adapter";
import { LLM_JUDGE_SYSTEM_PROMPT, type LlmJudgeMetricLevel } from "./llm-judge-seeds";
import { buildUserBase, type JudgePromptPayload } from "./llm-judge-prompt-builder";

export function stepsForMetrics(
  metricNames: readonly string[],
  evaluationStepsByMetric: Record<string, string[] | undefined>,
): string {
  return metricNames
    .map((name) => {
      const steps = evaluationStepsByMetric[name];
      if (!steps || steps.length === 0) return "";
      const numbered = steps.map((step, index) => `${index + 1}. ${step}`).join("\n");
      return `Evaluation steps for "${name}":\n${numbered}\n\n`;
    })
    .join("");
}

export function buildGEvalPrompt(params: {
  level: LlmJudgeMetricLevel;
  payload: JudgePromptPayload;
  metricNames: readonly string[];
  evaluationStepsByMetric: Record<string, string[] | undefined>;
  systemPrompt?: string;
}): { system: string; user: string } {
  const enrichedPayload = {
    ...params.payload,
    requested_metrics: params.metricNames.join(", "),
  };
  const userBase = buildUserBase(params.level, enrichedPayload);
  const steps = stepsForMetrics(params.metricNames, params.evaluationStepsByMetric);

  return {
    system: params.systemPrompt ?? LLM_JUDGE_SYSTEM_PROMPT,
    user: `${userBase}\n\nFollow these evaluation steps for each requested metric before scoring:\n\n${steps}`,
  };
}

const GENERATE_STEPS_SYSTEM_PROMPT = `You convert an evaluation criteria description into concrete evaluation steps for an LLM-as-judge metric.
Respond with JSON only using this schema:
{
  "steps": ["string — one concise evaluation step", ...]
}`;

const evaluationStepsResponseSchema = z.object({
  steps: z.array(z.string().min(1)).min(1),
});

// Runs once, at version-creation time, and the result is persisted as
// evaluationSteps on the adaptive_metric_versions row — unlike deepeval's
// GEval, which regenerates steps on every measure() call unless the caller
// caches them, qwery-eval's versions are already persisted entities, so
// there's no reason to pay for this call more than once per version.
export async function generateEvaluationSteps(params: {
  metricName: string;
  criteria: string;
}): Promise<string[] | null> {
  const raw = await completeJudgeJsonPrompt({
    system: GENERATE_STEPS_SYSTEM_PROMPT,
    user: [
      `Metric name: ${params.metricName}`,
      "",
      "Evaluation criteria:",
      params.criteria,
      "",
      "Generate 3-5 concise evaluation steps, in order, that make it clear how to judge this criteria.",
    ].join("\n"),
  });
  if (!raw) return null;

  try {
    const parsed = evaluationStepsResponseSchema.parse(JSON.parse(raw));
    return parsed.steps;
  } catch {
    return null;
  }
}
