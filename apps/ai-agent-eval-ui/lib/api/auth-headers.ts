const DEFAULT_DASHBOARD_API_KEY = "local-dev";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

export function getApiBaseUrl() {
  // Server-side (SSR, Server Components) runs as its own process/container
  // and can't reach the browser-facing URL the same way the browser does —
  // e.g. behind a reverse proxy, NEXT_PUBLIC_EVALS_API_BASE_URL is the public
  // origin (baked into the client bundle at build time), while the backend
  // is *also* reachable directly over the Docker-internal network under a
  // different address (e.g. http://backend:4097). INTERNAL_EVALS_API_BASE_URL
  // is deliberately NOT prefixed NEXT_PUBLIC_ (never bundle-inlined, always
  // read fresh from the actual container env) and only takes effect
  // server-side. Unset it stays undefined and this falls through to the
  // public URL — correct for local (non-Docker) dev, where server and
  // browser share one host and one address.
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

// Only still consumed by dashboard-events.ts, whose native EventSource can't
// send a custom Authorization header — it has no choice but a URL query
// param, and NEXT_PUBLIC_* is unavoidably bundle-visible for that use case.
// Every fetch-based call (withAuthHeaders below) no longer reads this.
export function getDashboardApiKey() {
  const configured =
    process.env.NEXT_PUBLIC_DASHBOARD_API_KEY?.trim() ??
    process.env.NEXT_PUBLIC_EVALS_API_KEY?.trim();

  return configured && configured.length > 0
    ? configured
    : DEFAULT_DASHBOARD_API_KEY;
}

// Deliberately NOT prefixed NEXT_PUBLIC_ — Next.js only inlines NEXT_PUBLIC_*
// vars into the client bundle, so this one never ships to the browser. It's
// the credential Server Components use to call the backend, since they run
// in Node during SSR and have no browser cookie jar to draw a session from
// (unlike a Client Component fetch, which the browser attaches the
// qwery_session cookie to automatically via credentials: "include").
function getServerApiKey(): string {
  const configured = process.env.EVALS_SERVER_API_KEY?.trim();
  return configured && configured.length > 0
    ? configured
    : DEFAULT_DASHBOARD_API_KEY;
}

// Every caller must also set `credentials: "include"` on the fetch itself —
// that's what makes the browser attach/accept the session cookie on these
// cross-origin (3001 -> 4097) requests. This function alone can't do that;
// `credentials` is a RequestInit field, not a header.
export function withAuthHeaders(headers?: HeadersInit): HeadersInit {
  if (typeof window !== "undefined") {
    // Browser: no shared secret goes into the bundle. The session cookie
    // (sent via credentials: "include") carries identity instead; an
    // unauthenticated visitor gets a 401 from the backend, same as before.
    return { ...(headers ?? {}) };
  }
  return {
    Authorization: `Bearer ${getServerApiKey()}`,
    ...(headers ?? {}),
  };
}

// For Server Component data fetches that must resolve the real signed-in
// caller — never the shared server key. The caller supplies the forwarded
// session cookie header itself (see lib/server/forwarded-session.ts, kept
// out of this file since it's also bundled for the browser, which can never
// import next/headers). Deliberately no fallback: if the forwarded headers
// carry no identity, the request goes out unauthenticated and the backend
// 401s, rather than this function silently substituting a shared identity.
export function withForwardedSessionHeaders(headers?: HeadersInit): HeadersInit {
  return { ...(headers ?? {}) };
}
