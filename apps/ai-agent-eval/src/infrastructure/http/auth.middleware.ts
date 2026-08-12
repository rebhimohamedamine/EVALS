import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import {
  getAdminApiKey,
  isValidApiKey,
} from "../persistence/project-scope";
import type { ApiKeyStore } from "../persistence/api-key.store";
import type { AuthService } from "../../application/auth.service";
import type { AuthenticatedIdentity } from "../../domain/user";

export const SESSION_COOKIE_NAME = "qwery_session";

export type AuthVariables = {
  apiKey: string;
  // Only set by sessionOrIdentityMiddleware — legacy bearerAuthMiddleware
  // routes never populate this, so treat it as optional everywhere.
  identity?: AuthenticatedIdentity;
};

export function extractBearerToken(
  authHeader: string | undefined,
): string | null {
  if (!authHeader) return null;
  const [scheme, token] = authHeader.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

export function resolveApiKeyFromRequest(params: {
  authorizationHeader?: string;
  xApiKeyHeader?: string;
  queryApiKey?: string;
}): string | null {
  const bearer = extractBearerToken(params.authorizationHeader);
  if (bearer) return bearer;
  const xApiKey = params.xApiKeyHeader?.trim();
  if (xApiKey) return xApiKey;
  const queryKey = params.queryApiKey?.trim();
  if (queryKey) return queryKey;
  return null;
}

// apiKeyStore is optional so every existing caller (`bearerAuthMiddleware()`,
// no args) keeps behaving exactly as before. Passed, it additionally accepts
// DB-backed keys issued via /auth/api-keys — without it, a key minted there
// would only work on the new /auth/* routes, not the legacy-gated ones.
export function bearerAuthMiddleware(
  apiKeyStore?: ApiKeyStore,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const apiKey = resolveApiKeyFromRequest({
      authorizationHeader: c.req.header("Authorization"),
      xApiKeyHeader: c.req.header("x-api-key"),
      queryApiKey: c.req.query("apiKey"),
    });
    if (apiKey && isValidApiKey(apiKey)) {
      c.set("apiKey", apiKey);
      return next();
    }
    if (apiKey && apiKeyStore && (await apiKeyStore.resolve(apiKey))) {
      c.set("apiKey", apiKey);
      return next();
    }
    return c.json({ error: "Missing or invalid Authorization header" }, 401);
  };
}

export function adminAuthMiddleware(): MiddlewareHandler<{
  Variables: AuthVariables;
}> {
  return async (c, next) => {
    const apiKey = extractBearerToken(c.req.header("Authorization"));
    const adminKey = getAdminApiKey();
    if (!apiKey || !adminKey || apiKey !== adminKey) {
      return c.json({ error: "Admin authorization required" }, 403);
    }
    c.set("apiKey", apiKey);
    await next();
  };
}

// Accepts either a session cookie (human/browser) or an API key
// (Bearer/x-api-key/query, SDK/MCP/CI), and resolves a real
// AuthenticatedIdentity for the request — unlike bearerAuthMiddleware,
// which only ever knows "some valid key was presented". Scoped to the new
// /auth/* routes for now; existing routes keep using bearerAuthMiddleware
// until they're migrated to role-aware authorization.
export function sessionOrIdentityMiddleware(
  authService: AuthService,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const sessionToken = getCookie(c, SESSION_COOKIE_NAME);
    const apiKey =
      resolveApiKeyFromRequest({
        authorizationHeader: c.req.header("Authorization"),
        xApiKeyHeader: c.req.header("x-api-key"),
        queryApiKey: c.req.query("apiKey"),
      }) ?? undefined;

    const identity = await authService.resolveIdentity({ sessionToken, apiKey });
    if (!identity) {
      return c.json({ error: "Authentication required" }, 401);
    }
    c.set("identity", identity);
    if (apiKey) c.set("apiKey", apiKey);
    await next();
  };
}
