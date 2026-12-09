import { getApiBaseUrl } from "@/lib/api/auth-headers";

export type SessionUser = {
  id: string;
  email: string;
  isSiteAdmin: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AuthIdentity = {
  userId: string | null;
  isSiteAdmin: boolean;
  apiKeyId: string | null;
  apiKeyProjectId: string | null;
};

export type Organization = {
  id: string;
  name: string;
  role: "member" | "admin";
  createdAt: string;
  updatedAt: string;
};

export type ApiKey = {
  id: string;
  name: string;
  projectId: string | null;
  orgId: string | null;
  createdBy: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

// Only ever present on the response from createApiKey — never stored or
// re-derivable afterward.
export type CreatedApiKey = ApiKey & { secret: string };

function authUrl(path: string): string {
  return `${getApiBaseUrl()}/auth${path}`;
}

// Session-cookie-based calls — deliberately NOT using withAuthHeaders()
// (the shared Bearer-key path other lib/api modules use). credentials:
// "include" is what makes the browser send/receive the qwery_session
// cookie on these cross-origin (3001 -> 4097) requests; the backend's CORS
// config allows it via an explicit origin + credentials:true.
async function authFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(authUrl(path), {
    ...init,
    credentials: "include",
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
}

export class AuthApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AuthApiError";
  }
}

async function parseOrThrow<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body = await response
      .json()
      .catch(() => ({ error: response.statusText }));
    throw new AuthApiError(body.error ?? "Request failed", response.status);
  }
  return (await response.json()) as T;
}

export type BootstrapState = {
  needsBootstrap: boolean;
  // True only when the instance has never had any account created — used to
  // tell a genuine first-run (offer to create the site admin) apart from an
  // instance that already has ordinary users but no site admin yet (offer
  // normal signup instead of silently promoting the visitor to admin).
  isFreshInstance: boolean;
};

export async function needsBootstrap(): Promise<BootstrapState> {
  const res = await authFetch("/needs-bootstrap", { cache: "no-store" });
  return parseOrThrow<BootstrapState>(res);
}

export type BootstrapResult = {
  user: SessionUser;
  // Present only on first-ever bootstrap — same "shown once" contract as createApiKey.
  integratorApiKey?: { secret: string; envVar: "EVAL_API_KEY" };
};

export async function bootstrap(
  email: string,
  password: string,
): Promise<BootstrapResult> {
  const res = await authFetch("/bootstrap", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  return parseOrThrow<BootstrapResult>(res);
}

export async function signUp(
  email: string,
  password: string,
): Promise<SessionUser> {
  const res = await authFetch("/signup", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const body = await parseOrThrow<{ user: SessionUser }>(res);
  return body.user;
}

export async function login(
  email: string,
  password: string,
): Promise<SessionUser> {
  const res = await authFetch("/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const body = await parseOrThrow<{ user: SessionUser }>(res);
  return body.user;
}

export async function logout(): Promise<void> {
  await authFetch("/logout", { method: "POST" });
}

export type CurrentSession = {
  identity: AuthIdentity;
  user: SessionUser | null;
  organizations: Organization[];
};

// Returns null (rather than throwing) on 401 — "not logged in" is an
// expected, common outcome for this call, not an error.
export async function getMe(): Promise<CurrentSession | null> {
  const res = await authFetch("/me", { cache: "no-store" });
  if (res.status === 401) return null;
  return parseOrThrow<CurrentSession>(res);
}

// ── Organizations ─────────────────────────────────────────────────────────

export async function createOrganization(name: string): Promise<Organization> {
  const res = await authFetch("/organizations", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
  return parseOrThrow<Organization>(res);
}

export async function listMyOrganizations(): Promise<Organization[]> {
  const res = await authFetch("/organizations", { cache: "no-store" });
  const body = await parseOrThrow<{ organizations: Organization[] }>(res);
  return body.organizations;
}

export async function updateOrganization(orgId: string, name: string): Promise<Organization> {
  const res = await authFetch(`/organizations/${encodeURIComponent(orgId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
  return parseOrThrow<Organization>(res);
}

export type OrganizationMember = {
  userId: string;
  orgId: string;
  role: "member" | "admin";
  email: string;
  createdAt: string;
  updatedAt: string;
};

export async function listOrganizationMembers(orgId: string): Promise<OrganizationMember[]> {
  const res = await authFetch(`/organizations/${encodeURIComponent(orgId)}/members`, {
    cache: "no-store",
  });
  const body = await parseOrThrow<{ members: OrganizationMember[] }>(res);
  return body.members;
}

export async function addOrganizationMember(
  orgId: string,
  email: string,
  role: "member" | "admin" = "member",
): Promise<OrganizationMember> {
  const res = await authFetch(`/organizations/${encodeURIComponent(orgId)}/members`, {
    method: "POST",
    body: JSON.stringify({ email, role }),
  });
  return parseOrThrow<OrganizationMember>(res);
}

export async function updateOrganizationMember(
  orgId: string,
  userId: string,
  role: "member" | "admin",
): Promise<OrganizationMember> {
  const res = await authFetch(
    `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ role }),
    },
  );
  return parseOrThrow<OrganizationMember>(res);
}

export async function removeOrganizationMember(orgId: string, userId: string): Promise<void> {
  await authFetch(
    `/organizations/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
    { method: "DELETE" },
  );
}

// ── API keys ─────────────────────────────────────────────────────────────

export async function listApiKeys(
  options: { projectId?: string; orgId?: string } = {},
): Promise<ApiKey[]> {
  const params = new URLSearchParams();
  if (options.projectId) params.set("projectId", options.projectId);
  if (options.orgId) params.set("orgId", options.orgId);
  const query = params.toString();
  const res = await authFetch(`/api-keys${query ? `?${query}` : ""}`, { cache: "no-store" });
  const body = await parseOrThrow<{ apiKeys: ApiKey[] }>(res);
  return body.apiKeys;
}

export async function createApiKey(
  name: string,
  options: { projectId?: string | null; orgId?: string | null } = {},
): Promise<CreatedApiKey> {
  const res = await authFetch("/api-keys", {
    method: "POST",
    body: JSON.stringify({
      name,
      projectId: options.projectId ?? undefined,
      orgId: options.orgId ?? undefined,
    }),
  });
  return parseOrThrow<CreatedApiKey>(res);
}

export async function revokeApiKey(id: string): Promise<void> {
  await authFetch(`/api-keys/${encodeURIComponent(id)}`, { method: "DELETE" });
}
