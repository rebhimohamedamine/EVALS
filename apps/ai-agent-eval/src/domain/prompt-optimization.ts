import { z } from "zod";

export const promptOptimizationCandidateScoreSchema = z
  .object({
    goldenId: z.string(),
    goldenIndex: z.number(),
    input: z.string(),
    expectedOutput: z.string().optional(),
    actualOutput: z.string(),
    scoresByMetric: z.record(z.string(), z.number()),
    aggregate: z.number(),
    metrics: z.array(
      z
        .object({
          name: z.string(),
          category: z.string().optional(),
          score: z.number(),
          passed: z.boolean().optional(),
          detail: z.string().optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export const promptOptimizationAcceptedIterationSchema = z.object({
  iteration: z.number(),
  beforeId: z.string(),
  afterId: z.string(),
  beforeScore: z.number(),
  afterScore: z.number(),
  delta: z.number(),
});

export const createPromptOptimizationReportSchema = z.object({
  projectId: z.string().optional(),
  label: z.string().optional(),
  optimizationId: z.string().min(1),
  algorithm: z.string().min(1),
  bestId: z.string().min(1),
  acceptedIterations: z.array(promptOptimizationAcceptedIterationSchema),
  parents: z.record(z.string(), z.string().nullable()),
  scores: z.record(z.string(), z.array(promptOptimizationCandidateScoreSchema)),
  // A `Prompt.toJSON()` value: `{textTemplate}` or `{messagesTemplate}` — kept
  // loose since the SDK owns that shape and this is a display-only mirror.
  prompts: z.record(z.string(), z.record(z.string(), z.unknown())),
});

export type CreatePromptOptimizationReportInput = z.infer<
  typeof createPromptOptimizationReportSchema
>;

export type StoredPromptOptimizationReport = CreatePromptOptimizationReportInput & {
  id: string;
  projectId: string;
  label: string;
  goldenCount: number;
  baselineScore: number | null;
  bestScore: number | null;
  createdAt: string;
};

export type PromptOptimizationReportSummary = {
  id: string;
  projectId: string;
  label: string;
  algorithm: string;
  bestId: string;
  goldenCount: number;
  baselineScore: number | null;
  bestScore: number | null;
  createdAt: string;
};
