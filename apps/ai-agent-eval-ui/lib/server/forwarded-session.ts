import { headers } from "next/headers";

// Server Components run on the Next.js server, a separate origin/process
// from the Hono backend — there is no shared request to read a session off
// directly (unlike a single-process app, where the same incoming request
// reaches both). This forwards the browser's original Cookie header
// verbatim to the backend fetch, so it can resolve the real signed-in
// caller instead of falling back to a shared, instance-wide identity.
//
// Deliberately name-agnostic: never reads or hardcodes the session cookie's
// name — that's the backend's own concern (auth.middleware.ts) — it just
// passes the whole header through untouched, like a transparent proxy.
//
// No fallback. Every current caller is already gated behind requiring a
// real session (see app/dashboard/layout.tsx), so there's no legitimate
// case where a cookie is missing here; if one somehow is, the backend
// 401s rather than silently authenticating as a shared/operator identity.
//
// Server-only (imports next/headers) — only ever import this from a
// Server Component (page.tsx, lib/server/*), never from anything that
// could end up in the client bundle.
export function forwardedCookieHeader(): HeadersInit {
  const cookie = headers().get("cookie");
  return cookie ? { cookie } : {};
}
