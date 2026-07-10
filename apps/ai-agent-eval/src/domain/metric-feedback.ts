import { z } from "zod";

export const metricFeedbackSourceTypeSchema = z.enum([
  "eval_run",
  "monitor",
  "trace_eval",
  "observability",
]);

export type MetricFeedbackSourceType = z.infer<
  typeof metricFeedbackSourceTypeSchema
>;

export const metricFeedbackEntityLevelSchema = z.enum([
  "case",
  "span",
  "trace",
  "session",
]);

export type MetricFeedbackEntityLevel = z.infer<
  typeof metricFeedbackEntityLevelSchema
>;

export const metricFeedbackVerdictSchema = z.enum(["agree", "disagree"]);

export type MetricFeedbackVerdict = z.infer<typeof metricFeedbackVerdictSchema>;

export const metricFeedbackSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1),
  metricName: z.string().min(1),
  metricVersionId: z.string().uuid().nullable().optional(),
  sourceType: metricFeedbackSourceTypeSchema,
  sourceId: z.string().min(1),
  entityLevel: metricFeedbackEntityLevelSchema,
  entityId: z.string().min(1),
  traceId: z.string().nullable().optional(),
  spanId: z.string().optional(),
  automatedScore: z.number().min(0).max(1).nullable().optional(),
  automatedLabel: z.string().nullable().optional(),
  automatedReason: z.string().nullable().optional(),
  verdict: metricFeedbackVerdictSchema,
  qualitativeFeedback: z.string().max(5000).nullable().optional(),
  suggestedScore: z.number().min(0).max(1).nullable().optional(),
  reviewerId: z.string().min(1),
  createdAt: z.string().datetime(),
});

export type MetricFeedback = z.infer<typeof metricFeedbackSchema>;

const metricFeedbackBodySchema = metricFeedbackSchema.omit({
  id: true,
  createdAt: true,
  reviewerId: true,
});

export const createMetricFeedbackSchema = metricFeedbackBodySchema.superRefine(
  (value, ctx) => {
    if (value.verdict === "disagree" && !value.qualitativeFeedback?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Qualitative feedback is required when disagreeing with a score",
        path: ["qualitativeFeedback"],
      });
    }
  },
);

export type CreateMetricFeedbackInput = z.infer<typeof createMetricFeedbackSchema> & {
  reviewerId: string;
};

export const listMetricFeedbackFilterSchema = z.object({
  projectId: z.string().min(1),
  metricName: z.string().min(1).optional(),
  verdict: metricFeedbackVerdictSchema.optional(),
  sourceType: metricFeedbackSourceTypeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export type ListMetricFeedbackFilter = z.infer<
  typeof listMetricFeedbackFilterSchema
>;

export type MetricFeedbackSummary = {
  metricName: string;
  total: number;
  agree: number;
  disagree: number;
  readyForRetune: boolean;
};
