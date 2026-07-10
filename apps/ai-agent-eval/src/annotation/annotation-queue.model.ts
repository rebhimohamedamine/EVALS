import { z } from "zod";

export const annotationQueueStatusSchema = z.enum(["pending", "reviewed"]);

export type AnnotationQueueStatus = z.infer<typeof annotationQueueStatusSchema>;

export const annotationQueueItemSchema = z.object({
  traceId: z.string().min(1),
  spanId: z.string().optional(),
  status: annotationQueueStatusSchema.default("pending"),
  assignedAt: z.string().datetime(),
  reviewedAt: z.string().datetime().optional(),
  reviewedBy: z.string().optional(),
});

export type AnnotationQueueItem = z.infer<typeof annotationQueueItemSchema>;

export const annotationQueueSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  items: z.array(annotationQueueItemSchema).default([]),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type AnnotationQueue = z.infer<typeof annotationQueueSchema>;

export const createAnnotationQueueSchema = annotationQueueSchema.omit({
  id: true,
  items: true,
  createdAt: true,
  updatedAt: true,
});

export const assignTracesSchema = z.object({
  traceIds: z.array(z.string().min(1)).min(1),
  spanId: z.string().optional(),
});

export const reviewQueueItemSchema = z.object({
  traceId: z.string().min(1),
  reviewedBy: z.string().min(1),
});
