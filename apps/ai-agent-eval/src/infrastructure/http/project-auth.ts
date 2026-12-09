import { asProjectId, type ProjectId } from "../../domain/project";
import { ProjectAccessDeniedError } from "../persistence/project-scope";
import type { AuthVariables } from "./auth.middleware";
import type { AuthService } from "../../application/auth.service";
import { ForbiddenError } from "../../application/auth.service";
import type { ProjectRole } from "../../domain/user";

export type ProjectAuthContext = {
  get: <K extends keyof AuthVariables>(key: K) => AuthVariables[K];
};

let authServiceRef: AuthService | undefined;

export function setAuthServiceForProjectAuth(authService: AuthService): void {
  authServiceRef = authService;
}

export function actorIdFromContext(c: ProjectAuthContext): string {
  const identity = c.get("identity");
  if (identity?.userId) return identity.userId;
  if (identity?.apiKeyId) return `api-key:${identity.apiKeyId}`;
  return "system";
}

/** Authorize an integrator API key (DB-backed) for a project. */
export async function authorizeApiKeyProjectAccess(
  apiKey: string,
  projectId: string,
  role: ProjectRole = "viewer",
): Promise<ProjectId> {
  const id = asProjectId(projectId);
  if (!authServiceRef) {
    throw new Error("Auth service not configured for project authorization");
  }
  const identity = await authServiceRef.resolveIdentity({ apiKey });
  if (!identity) throw new ProjectAccessDeniedError(id);
  await authServiceRef.requireProjectRole(identity, id, role);
  return id;
}

export async function requireProjectAccess(
  c: ProjectAuthContext,
  projectId: string,
): Promise<ProjectId> {
  const id = asProjectId(projectId);
  const identity = c.get("identity");
  if (!identity || !authServiceRef) {
    throw new ProjectAccessDeniedError(id);
  }
  const role = await authServiceRef.effectiveProjectRole(identity, id);
  if (!role) throw new ProjectAccessDeniedError(id);
  return id;
}

export async function requireProjectAdmin(
  c: ProjectAuthContext,
  projectId: string,
): Promise<ProjectId> {
  const id = asProjectId(projectId);
  const identity = c.get("identity");
  if (!identity || !authServiceRef) {
    throw new ProjectAccessDeniedError(id);
  }
  await authServiceRef.requireProjectRole(identity, id, "admin");
  return id;
}

export { ForbiddenError, ProjectAccessDeniedError };

export async function requireOptionalProjectAccess(
  c: ProjectAuthContext,
  projectId: string | undefined,
): Promise<ProjectId | undefined> {
  if (!projectId?.trim()) return undefined;
  return requireProjectAccess(c, projectId);
}

export async function listAccessibleProjectIdsForRequest(
  c: ProjectAuthContext,
): Promise<string[] | null> {
  const identity = c.get("identity");
  if (!identity || !authServiceRef) return [];
  return authServiceRef.listAccessibleProjectIds(identity);
}
