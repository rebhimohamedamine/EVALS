const DEFAULT_DASHBOARD_API_KEY = "local-dev";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

export function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");
  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

export function getDashboardApiKey() {
  const configured =
    process.env.NEXT_PUBLIC_DASHBOARD_API_KEY?.trim() ??
    process.env.NEXT_PUBLIC_EVALS_API_KEY?.trim();

  return configured && configured.length > 0
    ? configured
    : DEFAULT_DASHBOARD_API_KEY;
}

export function withAuthHeaders(headers?: HeadersInit): HeadersInit {
  return {
    Authorization: `Bearer ${getDashboardApiKey()}`,
    ...(headers ?? {}),
  };
}
