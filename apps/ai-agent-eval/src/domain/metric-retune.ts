import { z } from "zod";
import { adaptiveMetricFewShotExampleSchema } from "./adaptive-metric";

export const RETUNE_MIN_FEEDBACK = 5;

export const metricRetuneProposalSchema = z.object({
  criteriaPrompt: z.string().min(1),
  evaluationSteps: z.array(z.string().min(1)).optional(),
  fewShotExamples: z.array(adaptiveMetricFewShotExampleSchema).default([]),
  systemPrompt: z.string().min(1),
  changelog: z.string().min(1),
  mode: z.enum(["llm", "heuristic"]),
});

export type MetricRetuneProposal = z.infer<typeof metricRetuneProposalSchema>;

export const llmMetricRetuneResponseSchema = z.object({
  criteria_prompt: z.string().min(1).optional(),
  evaluation_steps: z.array(z.string().min(1)).optional(),
  few_shot_examples: z
    .array(
      z.object({
        input: z.string(),
        output: z.string(),
        score: z.coerce.number().min(0).max(1),
        reason: z.string(),
        verdict: z.enum(["agree", "disagree"]).optional(),
      }),
    )
    .default([]),
  system_prompt: z.string().min(1).optional(),
  changelog: z.string().min(1),
});

export type LlmMetricRetuneResponse = z.infer<typeof llmMetricRetuneResponseSchema>;

export function isReadyForRetune(summary: {
  total: number;
  agree: number;
  disagree: number;
}): boolean {
  return (
    summary.total >= RETUNE_MIN_FEEDBACK && summary.agree > 0 && summary.disagree > 0
  );
}
