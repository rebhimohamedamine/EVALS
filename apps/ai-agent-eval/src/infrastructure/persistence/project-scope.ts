import {
  asProjectId,
  DEFAULT_PROJECT_ID,
  type ProjectId,
} from "../../domain/project";

export class InvalidApiKeyError extends Error {
  constructor() {
    super("Invalid API key");
    this.name = "InvalidApiKeyError";
  }
}

export class ProjectAccessDeniedError extends Error {
  constructor(projectId: string) {
    super(`Access denied to project: ${projectId}`);
    this.name = "ProjectAccessDeniedError";
  }
}

function parseProjectApiKeys(): Record<string, ProjectId> {
  const raw = process.env["PROJECT_API_KEYS"]?.trim();
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return Object.fromEntries(
      Object.entries(parsed).map(([apiKey, projectId]) => [
        apiKey,
        asProjectId(projectId),
      ]),
    );
  } catch {
    return {};
  }
}

export function listConfiguredApiKeys(): string[] {
  const dashboardKey = getDashboardApiKey();
  return [
    ...(dashboardKey ? [dashboardKey] : []),
    ...(getAdminApiKey() ? [getAdminApiKey()!] : []),
    ...Object.keys(parseProjectApiKeys()),
  ];
}

// No more hardcoded "local-dev" fallback: an operator must explicitly set
// DASHBOARD_API_KEY (to a real secret) for this legacy identity to exist at
// all. Mirrors getAdminApiKey's shape below on purpose — same contract.
export function getDashboardApiKey(): string | undefined {
  const value = process.env["DASHBOARD_API_KEY"]?.trim();
  return value && value.length > 0 ? value : undefined;
}

export function getAdminApiKey(): string | undefined {
  const value = process.env["ADMIN_API_KEY"]?.trim();
  return value && value.length > 0 ? value : undefined;
}

export function isValidApiKey(apiKey: string): boolean {
  const dashboardKey = getDashboardApiKey();
  if (dashboardKey && apiKey === dashboardKey) return true;
  const adminKey = getAdminApiKey();
  if (adminKey && apiKey === adminKey) return true;
  return Object.prototype.hasOwnProperty.call(parseProjectApiKeys(), apiKey);
}

export function resolveProjectFromApiKey(apiKey: string): ProjectId {
  const mapped = parseProjectApiKeys()[apiKey];
  if (mapped) return mapped;
  const dashboardKey = getDashboardApiKey();
  const adminKey = getAdminApiKey();
  if ((dashboardKey && apiKey === dashboardKey) || (adminKey && apiKey === adminKey)) {
    return DEFAULT_PROJECT_ID;
  }
  throw new InvalidApiKeyError();
}

export function isProjectKeyMappingEnabled(): boolean {
  return Object.keys(parseProjectApiKeys()).length > 0;
}

export function assertProjectAccess(params: {
  apiKey: string;
  projectId: string;
}): ProjectId {
  const projectId = asProjectId(params.projectId);
  if (!isProjectKeyMappingEnabled()) {
    return projectId;
  }
  const allowed = resolveProjectFromApiKey(params.apiKey);
  if (allowed !== projectId) {
    throw new ProjectAccessDeniedError(projectId);
  }
  return projectId;
}

export function assertOptionalProjectAccess(params: {
  apiKey: string;
  projectId?: string;
}): ProjectId | undefined {
  if (!params.projectId?.trim()) return undefined;
  return assertProjectAccess({
    apiKey: params.apiKey,
    projectId: params.projectId.trim(),
  });
}
