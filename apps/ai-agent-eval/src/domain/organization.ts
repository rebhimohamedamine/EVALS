import { z } from "zod";
import { userIdSchema } from "./user";

export type OrganizationId = string & { readonly __brand: "OrganizationId" };

export const organizationIdSchema = z
  .string()
  .min(1)
  .transform((value) => value as OrganizationId);

export function asOrganizationId(value: string): OrganizationId {
  return organizationIdSchema.parse(value);
}

export const organizationRoleSchema = z.enum(["member", "admin"]);
export type OrganizationRole = z.infer<typeof organizationRoleSchema>;

const ORGANIZATION_ROLE_RANK: Record<OrganizationRole, number> = {
  member: 0,
  admin: 1,
};

export function organizationRoleAtLeast(role: OrganizationRole, min: OrganizationRole): boolean {
  return ORGANIZATION_ROLE_RANK[role] >= ORGANIZATION_ROLE_RANK[min];
}

export const organizationSchema = z.object({
  id: organizationIdSchema,
  name: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Organization = z.infer<typeof organizationSchema>;

export const createOrganizationSchema = z.object({
  name: z.string().min(1).max(120),
});
export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

export const updateOrganizationSchema = createOrganizationSchema;
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;

export const addOrganizationMemberSchema = z.object({
  email: z.string().email(),
  role: organizationRoleSchema.default("member"),
});
export type AddOrganizationMemberInput = z.infer<typeof addOrganizationMemberSchema>;

export const updateOrganizationMemberSchema = z.object({
  role: organizationRoleSchema,
});
export type UpdateOrganizationMemberInput = z.infer<typeof updateOrganizationMemberSchema>;

export const organizationMemberSchema = z.object({
  userId: userIdSchema,
  orgId: organizationIdSchema,
  role: organizationRoleSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type OrganizationMember = z.infer<typeof organizationMemberSchema>;

export type OrganizationMemberWithUser = OrganizationMember & { email: string };

// A caller's own organizations, each annotated with their role in it —
// what GET /auth/organizations and /auth/me return.
export type OrganizationWithRole = Organization & { role: OrganizationRole };
