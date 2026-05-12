import { z } from "zod";

export const annotationTypeSchema = z.enum([
  "categorical",
  "continuous",
  "freeform",
]);

export const annotationSourceSchema = z.enum(["human", "llm", "heuristic"]);

export const annotationRoleSchema = z.enum(["annotator", "reviewer", "admin"]);

export const annotationMetadataSchema = z
  .object({
    confidence: z.number().min(0).max(1).optional(),
    source: annotationSourceSchema.optional(),
    tags: z.array(z.string().min(1)).optional(),
  })
  .optional();

export const annotationSchema = z.object({
  id: z.string().min(1),
  trace_id: z.string().min(1),
  span_id: z.string().min(1).optional(),
  type: annotationTypeSchema,
  key: z.string().min(1),
  value: z.union([z.string(), z.number()]),
  metadata: annotationMetadataSchema,
  created_at: z.string().datetime(),
  updated_at: z.string().datetime().optional(),
  deleted_at: z.string().datetime().optional(),
  created_by: z.string().min(1),
});

export const annotationDefinitionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("categorical"),
    labels: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    type: z.literal("continuous"),
    range: z.tuple([z.number(), z.number()]),
  }),
  z.object({
    type: z.literal("freeform"),
    maxLength: z.number().int().positive().optional(),
  }),
]);

export const annotationConfigSchema = z.object({
  annotation_types: z.record(z.string(), annotationDefinitionSchema),
  version: z.string().min(1).optional(),
});

export const createAnnotationSchema = z.object({
  trace_id: z.string().min(1),
  span_id: z.string().min(1).optional(),
  type: annotationTypeSchema,
  key: z.string().min(1),
  value: z.union([z.string(), z.number()]),
  metadata: annotationMetadataSchema,
});

export const updateAnnotationSchema = createAnnotationSchema
  .omit({ trace_id: true })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one annotation field is required",
  });

export const listAnnotationsFilterSchema = z.object({
  trace_id: z.string().optional(),
  span_id: z.string().optional(),
  type: annotationTypeSchema.optional(),
  key: z.string().optional(),
  value: z.union([z.string(), z.number()]).optional(),
  created_by: z.string().optional(),
  include_deleted: z.boolean().optional(),
});

export type Annotation = z.infer<typeof annotationSchema>;
export type AnnotationType = z.infer<typeof annotationTypeSchema>;
export type AnnotationRole = z.infer<typeof annotationRoleSchema>;
export type AnnotationConfig = z.infer<typeof annotationConfigSchema>;
export type AnnotationDefinition = z.infer<typeof annotationDefinitionSchema>;
export type CreateAnnotationInput = z.infer<typeof createAnnotationSchema>;
export type UpdateAnnotationInput = z.infer<typeof updateAnnotationSchema>;
export type ListAnnotationsFilter = z.infer<typeof listAnnotationsFilterSchema>;

export const DEFAULT_ANNOTATION_CONFIG: AnnotationConfig = {
  version: "2026-05-12",
  annotation_types: {
    correctness: {
      type: "categorical",
      labels: ["correct", "incorrect"],
    },
    relevance: {
      type: "categorical",
      labels: ["relevant", "partially_relevant", "irrelevant"],
    },
    hallucination: {
      type: "categorical",
      labels: ["none", "minor", "major"],
    },
    latency: {
      type: "continuous",
      range: [0, 60000],
    },
    confidence: {
      type: "continuous",
      range: [0, 1],
    },
    toxicity: {
      type: "continuous",
      range: [0, 1],
    },
    note: {
      type: "freeform",
      maxLength: 5000,
    },
  },
};
