import type { MiddlewareHandler } from "hono";
import {
  getAdminApiKey,
  isValidApiKey,
} from "../persistence/project-scope";

export type AuthVariables = {
  apiKey: string;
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

export function bearerAuthMiddleware(): MiddlewareHandler<{
  Variables: AuthVariables;
}> {
  return async (c, next) => {
    const apiKey = resolveApiKeyFromRequest({
      authorizationHeader: c.req.header("Authorization"),
      xApiKeyHeader: c.req.header("x-api-key"),
      queryApiKey: c.req.query("apiKey"),
    });
    if (!apiKey || !isValidApiKey(apiKey)) {
      return c.json({ error: "Missing or invalid Authorization header" }, 401);
    }
    c.set("apiKey", apiKey);
    await next();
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
