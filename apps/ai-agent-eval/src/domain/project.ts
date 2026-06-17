import { z } from "zod";

export type ProjectId = string & { readonly __brand: "ProjectId" };

export const projectIdSchema = z
  .string()
  .min(1)
  .transform((value) => value as ProjectId);

export function asProjectId(value: string): ProjectId {
  return projectIdSchema.parse(value);
}

export const DEFAULT_PROJECT_ID = "default" as ProjectId;

export const DEFAULT_RETENTION_DAYS = 90;
