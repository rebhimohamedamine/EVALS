import { z } from "zod";

export type UserId = string & { readonly __brand: "UserId" };

export const userIdSchema = z
  .string()
  .min(1)
  .transform((value) => value as UserId);

export function asUserId(value: string): UserId {
  return userIdSchema.parse(value);
}

export const projectRoleSchema = z.enum(["viewer", "member", "admin"]);
export type ProjectRole = z.infer<typeof projectRoleSchema>;

const PROJECT_ROLE_RANK: Record<ProjectRole, number> = {
  viewer: 0,
  member: 1,
  admin: 2,
};

export function roleAtLeast(role: ProjectRole, min: ProjectRole): boolean {
  return PROJECT_ROLE_RANK[role] >= PROJECT_ROLE_RANK[min];
}

export const userSchema = z.object({
  id: userIdSchema,
  email: z.string().email(),
  isSiteAdmin: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type User = z.infer<typeof userSchema>;

export const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  isSiteAdmin: z.boolean().optional().default(false),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    email: z.string().email().optional(),
    password: z.string().min(8).optional(),
    isSiteAdmin: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const projectMemberSchema = z.object({
  userId: userIdSchema,
  projectId: z.string().min(1),
  role: projectRoleSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ProjectMember = z.infer<typeof projectMemberSchema>;

export const addProjectMemberSchema = z.object({
  userId: z.string().min(1),
  role: projectRoleSchema,
});
export type AddProjectMemberInput = z.infer<typeof addProjectMemberSchema>;

export const updateProjectMemberSchema = z.object({
  role: projectRoleSchema,
});
export type UpdateProjectMemberInput = z.infer<typeof updateProjectMemberSchema>;

// Public view of an API key — the secret itself is only ever returned once,
// from createApiKey, and is never stored or re-derivable afterward.
export const apiKeySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  projectId: z.string().nullable(),
  orgId: z.string().nullable(),
  createdBy: userIdSchema.nullable(),
  createdAt: z.string().datetime(),
  lastUsedAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

// A key is scoped to at most one of projectId/orgId — never both.
export const createApiKeySchema = z
  .object({
    name: z.string().min(1).max(120),
    projectId: z.string().min(1).nullable().optional(),
    orgId: z.string().min(1).nullable().optional(),
  })
  .refine((value) => !(value.projectId && value.orgId), {
    message: "An API key can be scoped to a project or an organization, not both",
  });
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

// The identity resolved for an authenticated request, regardless of whether
// it came from a session cookie or an API key.
export type AuthenticatedIdentity = {
  userId: UserId | null;
  isSiteAdmin: boolean;
  apiKeyId: string | null;
  apiKeyProjectId: string | null;
  apiKeyOrgId: string | null;
};
