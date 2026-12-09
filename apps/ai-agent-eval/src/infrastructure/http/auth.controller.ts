import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  AlreadyBootstrappedError,
  AuthService,
  ForbiddenError,
  InvalidCredentialsError,
  UserNotFoundError,
  type SessionResult,
} from "../../application/auth.service";
import { UserStoreRequiresPostgresError } from "../persistence/user.store";
import {
  createUserSchema,
  loginSchema,
  updateUserSchema,
  createApiKeySchema,
  addProjectMemberSchema,
  updateProjectMemberSchema,
  type AuthenticatedIdentity,
} from "../../domain/user";
import {
  SESSION_COOKIE_NAME,
  sessionOrIdentityMiddleware,
  type AuthVariables,
} from "./auth.middleware";

const SESSION_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days, matches SessionStore's TTL

function toHttpError(c: Context<{ Variables: AuthVariables }>, err: unknown) {
  if (err instanceof InvalidCredentialsError) {
    return c.json({ error: err.message }, 401);
  }
  if (err instanceof ForbiddenError) {
    return c.json({ error: err.message }, 403);
  }
  if (err instanceof UserNotFoundError) {
    return c.json({ error: err.message }, 404);
  }
  if (err instanceof AlreadyBootstrappedError) {
    return c.json({ error: err.message }, 409);
  }
  if (err instanceof UserStoreRequiresPostgresError) {
    return c.json({ error: err.message }, 503);
  }
  if (err instanceof z.ZodError) {
    return c.json({ error: "Invalid payload", issues: err.issues }, 400);
  }
  if (err instanceof Error && err.name === "EmailAlreadyRegisteredError") {
    return c.json({ error: err.message }, 409);
  }
  return c.json({ error: err instanceof Error ? err.message : "Internal error" }, 500);
}

// secure:false by default — this app is documented as local-only, served
// over http://localhost, where a Secure cookie would simply never be sent
// back. Set SESSION_COOKIE_SECURE=true if this is ever put behind HTTPS.
const cookieIsSecure = (process.env["SESSION_COOKIE_SECURE"] ?? "").toLowerCase() === "true";

function setSessionCookie(
  c: Context<{ Variables: AuthVariables }>,
  session: SessionResult,
): void {
  setCookie(c, SESSION_COOKIE_NAME, session.token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: cookieIsSecure,
    path: "/",
    maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
  });
}

function sessionResultToJson(session: SessionResult) {
  return {
    user: session.user,
    expiresAt: session.expiresAt,
    ...(session.integratorApiKey ? { integratorApiKey: session.integratorApiKey } : {}),
  };
}

export function createAuthRoutes(authService: AuthService) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const requireIdentity = sessionOrIdentityMiddleware(authService);

  app.get("/needs-bootstrap", async (c) => {
    try {
      const [needsBootstrap, isFreshInstance] = await Promise.all([
        authService.needsBootstrap(),
        authService.isFreshInstance(),
      ]);
      return c.json({ needsBootstrap, isFreshInstance });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/bootstrap", zValidator("json", createUserSchema.omit({ isSiteAdmin: true })), async (c) => {
    try {
      const session = await authService.bootstrapFirstAdmin(c.req.valid("json"));
      setSessionCookie(c, session);
      return c.json(sessionResultToJson(session), 201);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/signup", zValidator("json", createUserSchema.omit({ isSiteAdmin: true })), async (c) => {
    try {
      const session = await authService.signUp(c.req.valid("json"));
      setSessionCookie(c, session);
      return c.json(sessionResultToJson(session), 201);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/login", zValidator("json", loginSchema), async (c) => {
    try {
      const session = await authService.login(c.req.valid("json"));
      setSessionCookie(c, session);
      return c.json(sessionResultToJson(session));
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (token) await authService.logout(token);
    deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
    return c.json({ ok: true });
  });

  app.get("/me", requireIdentity, async (c) => {
    const identity = c.get("identity") as AuthenticatedIdentity;
    const [user, organizations] = await Promise.all([
      authService.getSelf(identity),
      authService.listMyOrganizations(identity),
    ]);
    return c.json({ identity, user, organizations });
  });

  // ── Users (site admin only, enforced in AuthService) ────────────────────

  app.get("/users", requireIdentity, async (c) => {
    try {
      return c.json({ users: await authService.listUsers(requireIdentityVar(c)) });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/users", requireIdentity, zValidator("json", createUserSchema), async (c) => {
    try {
      const user = await authService.createUser(c.req.valid("json"), requireIdentityVar(c));
      return c.json(user, 201);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.patch("/users/:id", requireIdentity, zValidator("json", updateUserSchema), async (c) => {
    try {
      const user = await authService.updateUser(
        c.req.param("id"),
        c.req.valid("json"),
        requireIdentityVar(c),
      );
      return c.json(user);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.delete("/users/:id", requireIdentity, async (c) => {
    try {
      await authService.deleteUser(c.req.param("id"), requireIdentityVar(c));
      return c.json({ ok: true });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  // ── API keys ─────────────────────────────────────────────────────────

  app.get("/api-keys", requireIdentity, async (c) => {
    try {
      const projectId = c.req.query("projectId");
      const orgId = c.req.query("orgId");
      return c.json({
        apiKeys: await authService.listApiKeys(requireIdentityVar(c), { projectId, orgId }),
      });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/api-keys", requireIdentity, zValidator("json", createApiKeySchema), async (c) => {
    try {
      const created = await authService.createApiKey(c.req.valid("json"), requireIdentityVar(c));
      // The secret is only ever visible in this one response.
      return c.json({ ...created.key, secret: created.secret }, 201);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.delete("/api-keys/:id", requireIdentity, async (c) => {
    try {
      await authService.revokeApiKey(c.req.param("id"), requireIdentityVar(c));
      return c.json({ ok: true });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  // ── Project membership ──────────────────────────────────────────────

  app.get("/projects/:projectId/members", requireIdentity, async (c) => {
    try {
      const members = await authService.listProjectMembers(
        c.req.param("projectId"),
        requireIdentityVar(c),
      );
      return c.json({ members });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post(
    "/projects/:projectId/members",
    requireIdentity,
    zValidator("json", addProjectMemberSchema),
    async (c) => {
      try {
        const { userId, role } = c.req.valid("json");
        const member = await authService.addProjectMember(
          c.req.param("projectId"),
          userId,
          role,
          requireIdentityVar(c),
        );
        return c.json(member, 201);
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  app.patch(
    "/projects/:projectId/members/:userId",
    requireIdentity,
    zValidator("json", updateProjectMemberSchema),
    async (c) => {
      try {
        const member = await authService.addProjectMember(
          c.req.param("projectId"),
          c.req.param("userId"),
          c.req.valid("json").role,
          requireIdentityVar(c),
        );
        return c.json(member);
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  app.delete("/projects/:projectId/members/:userId", requireIdentity, async (c) => {
    try {
      await authService.removeProjectMember(
        c.req.param("projectId"),
        c.req.param("userId"),
        requireIdentityVar(c),
      );
      return c.json({ ok: true });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  return app;
}

function requireIdentityVar(
  c: Context<{ Variables: AuthVariables }>,
): AuthenticatedIdentity {
  return c.get("identity") as AuthenticatedIdentity;
}
