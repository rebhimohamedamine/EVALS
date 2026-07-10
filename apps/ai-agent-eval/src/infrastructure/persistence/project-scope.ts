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
  return [
    getDashboardApiKey(),
    ...(getAdminApiKey() ? [getAdminApiKey()!] : []),
    ...Object.keys(parseProjectApiKeys()),
  ];
}

export function getDashboardApiKey(): string {
  return process.env["DASHBOARD_API_KEY"] ?? "local-dev";
}

export function getAdminApiKey(): string | undefined {
  const value = process.env["ADMIN_API_KEY"]?.trim();
  return value && value.length > 0 ? value : undefined;
}

export function isValidApiKey(apiKey: string): boolean {
  if (apiKey === getDashboardApiKey()) return true;
  if (getAdminApiKey() && apiKey === getAdminApiKey()) return true;
  return Object.prototype.hasOwnProperty.call(parseProjectApiKeys(), apiKey);
}

export function resolveProjectFromApiKey(apiKey: string): ProjectId {
  const mapped = parseProjectApiKeys()[apiKey];
  if (mapped) return mapped;
  if (apiKey === getDashboardApiKey() || apiKey === getAdminApiKey()) {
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
