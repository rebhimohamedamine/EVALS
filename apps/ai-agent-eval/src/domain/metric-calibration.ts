import { z } from "zod";
import { adaptiveMetricFewShotExampleSchema } from "./adaptive-metric";

export const metricCalibrationVersionStatsSchema = z.object({
  versionId: z.string().uuid().nullable(),
  version: z.number().int().nullable(),
  status: z.enum(["draft", "active", "archived"]).nullable(),
  agree: z.number().int().nonnegative(),
  disagree: z.number().int().nonnegative(),
  agreementRate: z.number().min(0).max(1).nullable(),
});

export type MetricCalibrationVersionStats = z.infer<
  typeof metricCalibrationVersionStatsSchema
>;

export const metricCalibrationDisagreementSchema = z.object({
  id: z.string().uuid(),
  qualitativeFeedback: z.string(),
  automatedScore: z.number().nullable().optional(),
  suggestedScore: z.number().nullable().optional(),
  createdAt: z.string().datetime(),
});

export type MetricCalibrationDisagreement = z.infer<
  typeof metricCalibrationDisagreementSchema
>;

export const metricCalibrationEntrySchema = z.object({
  metricName: z.string(),
  level: z.enum(["span", "trace", "session"]),
  feedbackTotal: z.number().int().nonnegative(),
  agree: z.number().int().nonnegative(),
  disagree: z.number().int().nonnegative(),
  agreementRate: z.number().min(0).max(1).nullable(),
  readyForRetune: z.boolean(),
  activeVersion: z
    .object({
      id: z.string().uuid(),
      version: z.number().int(),
      activatedAt: z.string().datetime().nullable().optional(),
    })
    .nullable(),
  draftCount: z.number().int().nonnegative(),
  latestRecalculationStatus: z
    .enum(["pending", "running", "completed", "failed", "partial"])
    .nullable()
    .optional(),
});

export type MetricCalibrationEntry = z.infer<typeof metricCalibrationEntrySchema>;

export const metricCalibrationDetailSchema = metricCalibrationEntrySchema.extend({
  versionStats: z.array(metricCalibrationVersionStatsSchema).default([]),
  topDisagreements: z.array(metricCalibrationDisagreementSchema).default([]),
  versions: z.array(
    z.object({
      id: z.string().uuid(),
      version: z.number().int(),
      status: z.enum(["draft", "active", "archived"]),
      feedbackCount: z.number().int().nonnegative(),
      parentVersionId: z.string().uuid().nullable().optional(),
      createdAt: z.string().datetime(),
      activatedAt: z.string().datetime().nullable().optional(),
    }),
  ),
});

export type MetricCalibrationDetail = z.infer<typeof metricCalibrationDetailSchema>;

export const adaptiveMetricExportSchema = z.object({
  exportedAt: z.string().datetime(),
  sourceProjectId: z.string().min(1),
  metricName: z.string().min(1),
  level: z.enum(["span", "trace", "session"]),
  baseRubricId: z.string().min(1),
  versions: z.array(
    z.object({
      version: z.number().int().positive(),
      status: z.enum(["draft", "active", "archived"]),
      systemPrompt: z.string().min(1),
      criteriaPrompt: z.string().min(1),
      fewShotExamples: z.array(adaptiveMetricFewShotExampleSchema).default([]),
      feedbackCount: z.number().int().nonnegative().default(0),
    }),
  ),
});

export type AdaptiveMetricExport = z.infer<typeof adaptiveMetricExportSchema>;

export const importAdaptiveMetricSchema = z.object({
  export: adaptiveMetricExportSchema,
  activateLatest: z.boolean().optional(),
});

export type ImportAdaptiveMetricInput = z.infer<typeof importAdaptiveMetricSchema>;
