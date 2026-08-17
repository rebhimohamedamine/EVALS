import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  AuthService,
  ForbiddenError,
  OrganizationNotFoundError,
  UserNotFoundError,
} from "../../application/auth.service";
import {
  addOrganizationMemberSchema,
  createOrganizationSchema,
  updateOrganizationMemberSchema,
  updateOrganizationSchema,
} from "../../domain/organization";
import type { AuthenticatedIdentity } from "../../domain/user";
import { sessionOrIdentityMiddleware, type AuthVariables } from "./auth.middleware";

type OrgContext = Context<{ Variables: AuthVariables }>;

function toHttpError(c: OrgContext, err: unknown) {
  if (err instanceof ForbiddenError) {
    return c.json({ error: err.message }, 403);
  }
  if (err instanceof UserNotFoundError || err instanceof OrganizationNotFoundError) {
    return c.json({ error: err.message }, 404);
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

  app.patch(
    "/organizations/:orgId",
    requireIdentity,
    zValidator("json", updateOrganizationSchema),
    async (c) => {
      try {
        const org = await authService.updateOrganization(
          c.req.param("orgId"),
          c.req.valid("json"),
          requireIdentityVar(c),
        );
        return c.json(org);
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  app.get("/organizations/:orgId/members", requireIdentity, async (c) => {
    try {
      const members = await authService.listOrganizationMembers(
        c.req.param("orgId"),
        requireIdentityVar(c),
      );
      return c.json({ members });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.post(
    "/organizations/:orgId/members",
    requireIdentity,
    zValidator("json", addOrganizationMemberSchema),
    async (c) => {
      try {
        const member = await authService.addOrganizationMember(
          c.req.param("orgId"),
          c.req.valid("json"),
          requireIdentityVar(c),
        );
        return c.json(member, 201);
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  app.patch(
    "/organizations/:orgId/members/:userId",
    requireIdentity,
    zValidator("json", updateOrganizationMemberSchema),
    async (c) => {
      try {
        const member = await authService.updateOrganizationMember(
          c.req.param("orgId"),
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

  app.delete("/organizations/:orgId/members/:userId", requireIdentity, async (c) => {
    try {
      await authService.removeOrganizationMember(
        c.req.param("orgId"),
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
