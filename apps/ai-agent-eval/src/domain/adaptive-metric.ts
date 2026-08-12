import { z } from "zod";
import type { LlmJudgeMetricLevel } from "../rubrics/llm-judge-seeds";

export const adaptiveMetricVersionStatusSchema = z.enum([
  "draft",
  "active",
  "archived",
]);

export type AdaptiveMetricVersionStatus = z.infer<
  typeof adaptiveMetricVersionStatusSchema
>;

export const evaluationMethodSchema = z.enum(["rubric", "g_eval"]);

export type EvaluationMethod = z.infer<typeof evaluationMethodSchema>;

export const adaptiveMetricFewShotExampleSchema = z.object({
  input: z.string(),
  output: z.string(),
  score: z.number().min(0).max(1),
  reason: z.string(),
  verdict: z.enum(["agree", "disagree"]).optional(),
});

export type AdaptiveMetricFewShotExample = z.infer<
  typeof adaptiveMetricFewShotExampleSchema
>;

export const adaptiveMetricOutputTypeSchema = z.enum([
  "boolean",
  "categorical",
  "count",
]);

export const adaptiveMetricThresholdOperatorSchema = z.enum([
  "=",
  ">",
  "<",
  ">=",
  "<=",
  "!=",
]);

const thresholdColorSchema = z
  .string()
  .regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, "Threshold color must be a hex color.");

export const adaptiveMetricThresholdSchema = z.object({
  id: z.string().min(1),
  operator: adaptiveMetricThresholdOperatorSchema,
  value: z.union([z.boolean(), z.string(), z.number()]),
  color: thresholdColorSchema,
});

export const adaptiveMetricJudgeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  model: z.string().min(1),
  integrationId: z.string().min(1).optional(),
  provider: z.string().min(1).optional(),
});

export const adaptiveMetricConfigurationSchema = z
  .object({
    selectedModel: z.string().min(1).optional(),
    integrationId: z.string().min(1).optional(),
    judgeCount: z.number().int().positive().max(25).default(1),
    judges: z.array(adaptiveMetricJudgeSchema).default([]),
    outputType: adaptiveMetricOutputTypeSchema.default("boolean"),
    thresholds: z.array(adaptiveMetricThresholdSchema).default([]),
  })
  .superRefine((configuration, ctx) => {
    if (configuration.judges.length !== configuration.judgeCount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["judges"],
        message: "Judge count must match the number of judge configurations.",
      });
    }

    for (const [index, threshold] of configuration.thresholds.entries()) {
      if (configuration.outputType === "boolean") {
        if (threshold.operator !== "=") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["thresholds", index, "operator"],
            message: "Boolean thresholds only support '='.",
          });
        }
        if (typeof threshold.value !== "boolean") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["thresholds", index, "value"],
            message: "Boolean thresholds must use True or False.",
          });
        }
      }

      if (configuration.outputType === "categorical") {
        if (threshold.operator !== "=") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["thresholds", index, "operator"],
            message: "Categorical thresholds only support '='.",
          });
        }
        if (typeof threshold.value !== "string" || threshold.value.trim().length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["thresholds", index, "value"],
            message: "Categorical thresholds require a category value.",
          });
        }
      }

      if (configuration.outputType === "count") {
        const value = typeof threshold.value === "number" ? threshold.value : Number(threshold.value);
        if (!Number.isFinite(value)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["thresholds", index, "value"],
            message: "Count thresholds require a valid number.",
          });
        }
      }
    }
  });

export type AdaptiveMetricOutputType = z.infer<typeof adaptiveMetricOutputTypeSchema>;
export type AdaptiveMetricThreshold = z.infer<typeof adaptiveMetricThresholdSchema>;
export type AdaptiveMetricJudge = z.infer<typeof adaptiveMetricJudgeSchema>;
export type AdaptiveMetricConfiguration = z.infer<typeof adaptiveMetricConfigurationSchema>;

export const adaptiveMetricSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1),
  name: z.string().min(1),
  level: z.enum(["span", "trace", "session"]),
  baseRubricId: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type AdaptiveMetric = z.infer<typeof adaptiveMetricSchema>;

export const adaptiveMetricVersionSchema = z.object({
  id: z.string().uuid(),
  metricId: z.string().uuid(),
  version: z.number().int().positive(),
  status: adaptiveMetricVersionStatusSchema,
  systemPrompt: z.string().min(1),
  criteriaPrompt: z.string().min(1),
  evaluationMethod: evaluationMethodSchema.default("rubric"),
  evaluationSteps: z.array(z.string()).optional(),
  fewShotExamples: z.array(adaptiveMetricFewShotExampleSchema).default([]),
  configuration: adaptiveMetricConfigurationSchema.optional(),
  parentVersionId: z.string().uuid().nullable().optional(),
  feedbackCount: z.number().int().nonnegative().default(0),
  createdBy: z.string().min(1),
  createdAt: z.string().datetime(),
  activatedAt: z.string().datetime().nullable().optional(),
});

export type AdaptiveMetricVersion = z.infer<typeof adaptiveMetricVersionSchema>;

export type AdaptiveMetricWithActiveVersion = AdaptiveMetric & {
  activeVersion: AdaptiveMetricVersion | null;
};

export const createAdaptiveMetricVersionSchema = z.object({
  systemPrompt: z.string().min(1),
  criteriaPrompt: z.string().min(1),
  evaluationMethod: evaluationMethodSchema.optional(),
  evaluationSteps: z.array(z.string()).optional(),
  fewShotExamples: z.array(adaptiveMetricFewShotExampleSchema).optional(),
  configuration: adaptiveMetricConfigurationSchema.optional(),
  parentVersionId: z.string().uuid().nullable().optional(),
  feedbackCount: z.number().int().nonnegative().optional(),
  createdBy: z.string().min(1),
});

export type CreateAdaptiveMetricVersionInput = z.infer<
  typeof createAdaptiveMetricVersionSchema
>;

export type AdaptivePromptOverrides = {
  criteriaByMetric: Record<string, string>;
  systemPrompt?: string;
  versionIdsByMetric: Record<string, string>;
  evaluationMethodByMetric: Record<string, EvaluationMethod>;
  evaluationStepsByMetric: Record<string, string[] | undefined>;
  fewShotExamplesByMetric: Record<string, AdaptiveMetricFewShotExample[]>;
};

export type AdaptiveMetricLevel = LlmJudgeMetricLevel;
