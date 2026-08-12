import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { AuthService, ForbiddenError } from "../../application/auth.service";
import { createOrganizationSchema } from "../../domain/organization";
import type { AuthenticatedIdentity } from "../../domain/user";
import { sessionOrIdentityMiddleware, type AuthVariables } from "./auth.middleware";

type OrgContext = Context<{ Variables: AuthVariables }>;

function toHttpError(c: OrgContext, err: unknown) {
  if (err instanceof ForbiddenError) {
    return c.json({ error: err.message }, 403);
  }
  if (err instanceof z.ZodError) {
    return c.json({ error: "Invalid payload", issues: err.issues }, 400);
  }
  if (err instanceof Error && err.name === "OrganizationNameTakenError") {
    return c.json({ error: err.message }, 409);
  }
  return c.json({ error: err instanceof Error ? err.message : "Internal error" }, 500);
}

function requireIdentityVar(c: OrgContext): AuthenticatedIdentity {
  return c.get("identity") as AuthenticatedIdentity;
}

export function createOrganizationRoutes(authService: AuthService) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const requireIdentity = sessionOrIdentityMiddleware(authService);

  app.get("/organizations", requireIdentity, async (c) => {
    try {
      const organizations = await authService.listMyOrganizations(requireIdentityVar(c));
      return c.json({ organizations });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post("/organizations", requireIdentity, zValidator("json", createOrganizationSchema), async (c) => {
    try {
      const org = await authService.createOrganization(c.req.valid("json"), requireIdentityVar(c));
      return c.json(org, 201);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  return app;
}
