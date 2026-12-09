export type FreshCredentialSource = "bootstrap" | "project-create" | "api-key-mint";

export type FreshCredentials = {
  apiKey: string;
  projectId: string | null;
  source: FreshCredentialSource;
  createdAt: number;
};

export const FRESH_CREDENTIALS_STORAGE_KEY = "evals-fresh-credentials";

function isFreshCredentials(value: unknown): value is FreshCredentials {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.apiKey === "string" &&
    record.apiKey.length > 0 &&
    (record.projectId === null || typeof record.projectId === "string") &&
    (record.source === "bootstrap" ||
      record.source === "project-create" ||
      record.source === "api-key-mint") &&
    typeof record.createdAt === "number"
  );
}

export function stashFreshCredentials(
  input: Omit<FreshCredentials, "createdAt"> & { createdAt?: number },
): void {
  if (typeof window === "undefined") return;
  const payload: FreshCredentials = {
    apiKey: input.apiKey,
    projectId: input.projectId,
    source: input.source,
    createdAt: input.createdAt ?? Date.now(),
  };
  window.sessionStorage.setItem(FRESH_CREDENTIALS_STORAGE_KEY, JSON.stringify(payload));
}

export function peekFreshCredentials(): FreshCredentials | null {
  if (typeof window === "undefined") return null;
  const raw = window.sessionStorage.getItem(FRESH_CREDENTIALS_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isFreshCredentials(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearFreshCredentials(): void {
  if (typeof window === "undefined") return;
  window.sessionStorage.removeItem(FRESH_CREDENTIALS_STORAGE_KEY);
}
