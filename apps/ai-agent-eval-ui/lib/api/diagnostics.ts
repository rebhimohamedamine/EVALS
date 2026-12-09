import { getApiBaseUrl, withAuthHeaders } from "@/lib/api/auth-headers";

export type DiagnosticSeverity = "critical" | "high" | "medium" | "low";
export type DiagnosticIssueStatus = "open" | "resolved";

export type DiagnosticSettings = {
  projectId: string;
  enabled: boolean;
  dailyEnabled: boolean;
  updatedAt: string;
};

export type DiagnosticScan = {
  id: string;
  projectId: string;
  status: "pending" | "running" | "completed" | "failed";
  windowFrom: string;
  windowTo: string;
  tracesScanned: number;
  issuesUpserted: number;
  error?: string;
  createdAt: string;
  completedAt?: string;
};

export type DiagnosticIssue = {
  id: string;
  projectId: string;
  signatureKey: string;
  title: string;
  summary: string;
  rootCause: string;
  suggestedFix: string;
  severity: DiagnosticSeverity;
  status: DiagnosticIssueStatus;
  failureMode: string;
  occurrenceCount: number;
  lastScanCount: number;
  affectedSessions: number;
  sampleTraceIds: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt?: string;
  createdAt: string;
  updatedAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function coerceString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

async function readJson(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

function fail(payload: unknown, status: number, fallback: string): never {
  const message = isRecord(payload) ? coerceString(payload.error) : null;
  throw new Error(message ?? `${fallback} (${status})`);
}

export async function getDiagnosticSettings(
  projectId: string,
): Promise<DiagnosticSettings> {
  const response = await fetch(
    `${getApiBaseUrl()}/diagnostics/settings?projectId=${encodeURIComponent(projectId)}`,
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to load settings");
  if (!isRecord(payload) || !isRecord(payload.settings)) {
    throw new Error("Invalid diagnostics settings response");
  }
  return payload.settings as DiagnosticSettings;
}

export async function updateDiagnosticSettings(input: {
  projectId: string;
  enabled?: boolean;
  dailyEnabled?: boolean;
}): Promise<DiagnosticSettings> {
  const response = await fetch(`${getApiBaseUrl()}/diagnostics/settings`, {
    method: "PATCH",
    cache: "no-store",
    credentials: "include",
    headers: withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  });
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to update settings");
  if (!isRecord(payload) || !isRecord(payload.settings)) {
    throw new Error("Invalid diagnostics settings response");
  }
  return payload.settings as DiagnosticSettings;
}

export async function listDiagnosticIssues(input: {
  projectId: string;
  status?: DiagnosticIssueStatus;
}): Promise<DiagnosticIssue[]> {
  const params = new URLSearchParams({ projectId: input.projectId });
  if (input.status) params.set("status", input.status);
  const response = await fetch(
    `${getApiBaseUrl()}/diagnostics/issues?${params.toString()}`,
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to list issues");
  if (!isRecord(payload) || !Array.isArray(payload.issues)) {
    throw new Error("Invalid diagnostics issues response");
  }
  return payload.issues as DiagnosticIssue[];
}

export async function getDiagnosticIssue(
  issueId: string,
): Promise<DiagnosticIssue> {
  const response = await fetch(
    `${getApiBaseUrl()}/diagnostics/issues/${encodeURIComponent(issueId)}`,
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to load issue");
  if (!isRecord(payload) || !isRecord(payload.issue)) {
    throw new Error("Invalid diagnostics issue response");
  }
  return payload.issue as DiagnosticIssue;
}

export async function resolveDiagnosticIssue(
  issueId: string,
): Promise<DiagnosticIssue> {
  const response = await fetch(
    `${getApiBaseUrl()}/diagnostics/issues/${encodeURIComponent(issueId)}/resolve`,
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to resolve issue");
  if (!isRecord(payload) || !isRecord(payload.issue)) {
    throw new Error("Invalid diagnostics issue response");
  }
  return payload.issue as DiagnosticIssue;
}

export async function reopenDiagnosticIssue(
  issueId: string,
): Promise<DiagnosticIssue> {
  const response = await fetch(
    `${getApiBaseUrl()}/diagnostics/issues/${encodeURIComponent(issueId)}/reopen`,
    {
      method: "POST",
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to reopen issue");
  if (!isRecord(payload) || !isRecord(payload.issue)) {
    throw new Error("Invalid diagnostics issue response");
  }
  return payload.issue as DiagnosticIssue;
}

export async function listDiagnosticScans(
  projectId: string,
): Promise<DiagnosticScan[]> {
  const response = await fetch(
    `${getApiBaseUrl()}/diagnostics/scans?projectId=${encodeURIComponent(projectId)}`,
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Failed to list scans");
  if (!isRecord(payload) || !Array.isArray(payload.scans)) {
    throw new Error("Invalid diagnostics scans response");
  }
  return payload.scans as DiagnosticScan[];
}

export async function runDiagnosticScan(projectId: string): Promise<{
  scan: DiagnosticScan;
  issues: DiagnosticIssue[];
}> {
  const response = await fetch(`${getApiBaseUrl()}/diagnostics/scans`, {
    method: "POST",
    cache: "no-store",
    credentials: "include",
    headers: withAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ projectId }),
  });
  const payload = await readJson(response);
  if (!response.ok) fail(payload, response.status, "Diagnostic scan failed");
  if (!isRecord(payload) || !isRecord(payload.scan) || !Array.isArray(payload.issues)) {
    throw new Error("Invalid diagnostic scan response");
  }
  return {
    scan: payload.scan as DiagnosticScan,
    issues: payload.issues as DiagnosticIssue[],
  };
}
