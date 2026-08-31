import { asProjectId, type ProjectId } from "../../domain/project";
import { assertProjectAccess, ProjectAccessDeniedError } from "../persistence/project-scope";
import type { AuthVariables } from "./auth.middleware";
import type { AuthService } from "../../application/auth.service";
import { ForbiddenError } from "../../application/auth.service";

type ProjectAuthContext = {
  get: <K extends keyof AuthVariables>(key: K) => AuthVariables[K];
};

let authServiceRef: AuthService | undefined;

// Set once at server startup (see server.ts). A module-level reference, not
// a parameter, so the ~15 controllers already calling requireProjectAccess
// didn't all need their factory signatures threaded with authService just
// for this — the same tradeoff getContainer() already makes for DI here.
export function setAuthServiceForProjectAuth(authService: AuthService): void {
  authServiceRef = authService;
}

export function actorIdFromContext(c: ProjectAuthContext): string {
  const identity = c.get("identity");
  if (identity?.userId) return identity.userId;
  if (identity?.apiKeyId) return `api-key:${identity.apiKeyId}`;
  return "system";
}

export async function requireProjectAccess(
  c: ProjectAuthContext,
  projectId: string,
): Promise<ProjectId> {
  const id = asProjectId(projectId);
  const identity = c.get("identity");
  if (identity && authServiceRef) {
    const role = await authServiceRef.effectiveProjectRole(identity, id);
    if (!role) throw new ProjectAccessDeniedError(id);
    return id;
  }
  // Fallback for a request that reaches here without a resolved identity
  // (e.g. a test harness that sets apiKey directly without running
  // sessionOrIdentityMiddleware) — the same check this function has always
  // done, keyed off the legacy env-var key model.
  return assertProjectAccess({ apiKey: c.get("apiKey"), projectId });
}

export async function requireProjectAdmin(
  c: ProjectAuthContext,
  projectId: string,
): Promise<ProjectId> {
  const id = asProjectId(projectId);
  const identity = c.get("identity");
  if (identity && authServiceRef) {
    await authServiceRef.requireProjectRole(identity, id, "admin");
    return id;
  }
  return assertProjectAccess({ apiKey: c.get("apiKey"), projectId });
}

export { ForbiddenError, ProjectAccessDeniedError };

export async function requireOptionalProjectAccess(
  c: ProjectAuthContext,
  projectId: string | undefined,
): Promise<ProjectId | undefined> {
  if (!projectId?.trim()) return undefined;
  return requireProjectAccess(c, projectId);
}

// The "list what I may see" counterpart to requireProjectAccess, for listing
// endpoints (connectors, pipelines, ...) whose rows only carry a project_id
// — there's no single already-known projectId to gate on when the caller
// didn't pass one, so requireOptionalProjectAccess no-ops in exactly that
// case. Returns null (unrestricted — keep the pre-existing unscoped
// behavior) when there's no identity to scope by, same conservative
// fallback requireProjectAccess uses for a request that bypassed
// sessionOrIdentityMiddleware; otherwise a concrete (possibly empty) array
// of project ids to restrict to.
export async function listAccessibleProjectIdsForRequest(
  c: ProjectAuthContext,
): Promise<string[] | null> {
  const identity = c.get("identity");
  if (!identity || !authServiceRef) return null;
  return authServiceRef.listAccessibleProjectIds(identity);
}
