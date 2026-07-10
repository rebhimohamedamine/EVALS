import type { ProjectId } from "../../domain/project";
import { assertProjectAccess } from "../persistence/project-scope";
import type { AuthVariables } from "./auth.middleware";

type ProjectAuthContext = {
  get: <K extends keyof AuthVariables>(key: K) => AuthVariables[K];
};

export function requireProjectAccess(
  c: ProjectAuthContext,
  projectId: string,
): ProjectId {
  return assertProjectAccess({
    apiKey: c.get("apiKey"),
    projectId,
  });
}

export function requireOptionalProjectAccess(
  c: ProjectAuthContext,
  projectId: string | undefined,
): ProjectId | undefined {
  if (!projectId?.trim()) return undefined;
  return requireProjectAccess(c, projectId);
}
