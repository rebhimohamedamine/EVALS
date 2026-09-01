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

/** Integrator API key from env — used by background workers only. */
export function getEvalApiKeyFromEnv(): string | undefined {
  const value = process.env["EVAL_API_KEY"]?.trim();
  return value && value.length > 0 ? value : undefined;
}

/** Separate admin gate for destructive ops — not part of integrator auth. */
export function getAdminApiKey(): string | undefined {
  const value = process.env["ADMIN_API_KEY"]?.trim();
  return value && value.length > 0 ? value : undefined;
}

/** Keys available to background job hash resolution. */
export function listConfiguredApiKeys(): string[] {
  const evalKey = getEvalApiKeyFromEnv();
  const adminKey = getAdminApiKey();
  return [...(evalKey ? [evalKey] : []), ...(adminKey ? [adminKey] : [])];
}

export function isValidApiKey(apiKey: string): boolean {
  return listConfiguredApiKeys().includes(apiKey);
}
