import { z } from "zod";

export const metricRecalculationScopeSchema = z.enum(["feedback", "manual"]);

export type MetricRecalculationScope = z.infer<typeof metricRecalculationScopeSchema>;

export const metricRecalculationStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "failed",
  "partial",
]);

export type MetricRecalculationStatus = z.infer<
  typeof metricRecalculationStatusSchema
>;

export const metricScoreComparisonSchema = z.object({
  entityLevel: z.enum(["case", "span", "trace", "session"]),
  entityId: z.string().min(1),
  traceId: z.string().nullable().optional(),
  previousScore: z.number().min(0).max(1).nullable().optional(),
  previousVersionId: z.string().uuid().nullable().optional(),
  newScore: z.number().min(0).max(1).nullable().optional(),
  newVersionId: z.string().uuid().nullable().optional(),
  delta: z.number().nullable().optional(),
  detail: z.string().nullable().optional(),
  error: z.string().nullable().optional(),
});

export type MetricScoreComparison = z.infer<typeof metricScoreComparisonSchema>;

export const metricRecalculationRunSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1),
  metricId: z.string().uuid(),
  metricName: z.string().min(1),
  versionId: z.string().uuid(),
  previousVersionId: z.string().uuid().nullable().optional(),
  scope: metricRecalculationScopeSchema,
  status: metricRecalculationStatusSchema,
  totalEntities: z.number().int().nonnegative(),
  completedEntities: z.number().int().nonnegative(),
  failedEntities: z.number().int().nonnegative(),
  comparisons: z.array(metricScoreComparisonSchema).default([]),
  error: z.string().nullable().optional(),
  createdBy: z.string().min(1),
  createdAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable().optional(),
});

export type MetricRecalculationRun = z.infer<typeof metricRecalculationRunSchema>;
