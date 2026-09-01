const DEFAULT_API_BASE_URL = "http://localhost:4097";

export function getApiBaseUrl() {
  const internal =
    typeof window === "undefined"
      ? process.env.INTERNAL_EVALS_API_BASE_URL?.trim()
      : undefined;
  const configured = internal || process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");
  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

// Every browser fetch uses the session cookie (credentials: "include").
// Server Components forward the session via withForwardedSessionHeaders.
export function withAuthHeaders(headers?: HeadersInit): HeadersInit {
  return { ...(headers ?? {}) };
}

export function withForwardedSessionHeaders(headers?: HeadersInit): HeadersInit {
  return { ...(headers ?? {}) };
}
