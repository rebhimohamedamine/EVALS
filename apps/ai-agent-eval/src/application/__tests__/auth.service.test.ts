import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AlreadyBootstrappedError,
  AuthService,
  ForbiddenError,
  InvalidCredentialsError,
} from "../auth.service";
import { createFakeAuthService } from "./auth-fakes";
import { asUserId, type AuthenticatedIdentity } from "../../domain/user";
import { UserStore } from "../../infrastructure/persistence/user.store";
import { SessionStore } from "../../infrastructure/persistence/session.store";
import { ApiKeyStore } from "../../infrastructure/persistence/api-key.store";
import { ProjectMemberStore } from "../../infrastructure/persistence/project-member.store";
import { OrganizationStore } from "../../infrastructure/persistence/organization.store";
import { OrganizationMemberStore } from "../../infrastructure/persistence/organization-member.store";
import { EvalProjectOrgStore } from "../../infrastructure/persistence/eval-project-org.store";

const NOBODY: AuthenticatedIdentity = {
  userId: null,
  isSiteAdmin: false,
  apiKeyId: null,
  apiKeyProjectId: null,
  apiKeyOrgId: null,
};

describe("AuthService", () => {
  let ctx: ReturnType<typeof createFakeAuthService>;

  beforeEach(() => {
    ctx = createFakeAuthService();
  });

  describe("bootstrap", () => {
    it("creates the first user as a site admin and logs them in", async () => {
      expect(await ctx.authService.needsBootstrap()).toBe(true);

      const session = await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });

      expect(session.user.isSiteAdmin).toBe(true);
      expect(session.token).toBeTruthy();
      expect(await ctx.authService.needsBootstrap()).toBe(false);
    });

    it("refuses to bootstrap a second admin once one exists", async () => {
      await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });

      await expect(
        ctx.authService.bootstrapFirstAdmin({
          email: "second@example.com",
          password: "correct-horse",
        }),
      ).rejects.toBeInstanceOf(AlreadyBootstrappedError);
    });
  });

  describe("signUp", () => {
    it("creates a non-admin account and logs it in", async () => {
      const session = await ctx.authService.signUp({
        email: "person@example.com",
        password: "correct-horse",
      });

      expect(session.user.isSiteAdmin).toBe(false);
      expect(session.token).toBeTruthy();
    });

    it("ignores an isSiteAdmin field even if somehow present on the input", async () => {
      const session = await ctx.authService.signUp({
        email: "person@example.com",
        password: "correct-horse",
        // @ts-expect-error — signUp's input type has no isSiteAdmin; this
        // proves the service itself won't honor one even if a caller forged it.
        isSiteAdmin: true,
      });

      expect(session.user.isSiteAdmin).toBe(false);
    });

    it("does not consume the bootstrap slot — a real admin can still be bootstrapped afterward", async () => {
      await ctx.authService.signUp({ email: "person@example.com", password: "correct-horse" });
      expect(await ctx.authService.needsBootstrap()).toBe(true);

      const adminSession = await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });

      expect(adminSession.user.isSiteAdmin).toBe(true);
      expect(await ctx.authService.needsBootstrap()).toBe(false);
    });

    it("leaves the instance needing bootstrap but no longer fresh — the login page must not default new visitors into becoming admin here", async () => {
      expect(await ctx.authService.isFreshInstance()).toBe(true);

      await ctx.authService.signUp({ email: "person@example.com", password: "correct-horse" });

      expect(await ctx.authService.needsBootstrap()).toBe(true);
      expect(await ctx.authService.isFreshInstance()).toBe(false);
    });
  });

  describe("login", () => {
    it("logs in with correct credentials", async () => {
      await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });

      const session = await ctx.authService.login({
        email: "admin@example.com",
        password: "correct-horse",
      });

      expect(session.user.email).toBe("admin@example.com");
    });

    it("rejects an incorrect password", async () => {
      await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });

      await expect(
        ctx.authService.login({ email: "admin@example.com", password: "wrong" }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it("rejects an unknown email", async () => {
      await expect(
        ctx.authService.login({ email: "nobody@example.com", password: "whatever" }),
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });
  });

  describe("resolveIdentity", () => {
    it("resolves a session token to the owning user", async () => {
      const session = await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });

      const identity = await ctx.authService.resolveIdentity({ sessionToken: session.token });

      expect(identity?.userId).toBe(session.user.id);
      expect(identity?.isSiteAdmin).toBe(true);
    });

    it("returns null for an unknown session token", async () => {
      expect(await ctx.authService.resolveIdentity({ sessionToken: "bogus" })).toBeNull();
    });

    it("resolves an API key without a userId", async () => {
      const admin = await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });
      const adminIdentity: AuthenticatedIdentity = {
        userId: admin.user.id,
        isSiteAdmin: true,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };
      const created = await ctx.authService.createApiKey({ name: "ci" }, adminIdentity);

      const identity = await ctx.authService.resolveIdentity({ apiKey: created.secret });

      expect(identity?.userId).toBeNull();
      expect(identity?.apiKeyId).toBe(created.key.id);
    });

    it("returns null when neither a session token nor an API key is given", async () => {
      expect(await ctx.authService.resolveIdentity({})).toBeNull();
    });
  });

  describe("resolveIdentity — legacy env-var key fallback", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      process.env = { ...originalEnv };
      delete process.env["PROJECT_API_KEYS"];
      delete process.env["ADMIN_API_KEY"];
      process.env["DASHBOARD_API_KEY"] = "local-dev";
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    it("resolves the default DASHBOARD_API_KEY as an unrestricted (site-admin-equivalent) identity", async () => {
      const identity = await ctx.authService.resolveIdentity({ apiKey: "local-dev" });

      expect(identity).not.toBeNull();
      expect(identity?.isSiteAdmin).toBe(true);
      expect(identity?.apiKeyProjectId).toBeNull();
    });

    it("resolves a PROJECT_API_KEYS entry as scoped to its mapped project, not site-admin", async () => {
      process.env["PROJECT_API_KEYS"] = JSON.stringify({ "key-a": "project-a" });

      const identity = await ctx.authService.resolveIdentity({ apiKey: "key-a" });

      expect(identity?.isSiteAdmin).toBe(false);
      expect(identity?.apiKeyProjectId).toBe("project-a");
      expect(await ctx.authService.effectiveProjectRole(identity!, "project-a")).toBe("admin");
      expect(await ctx.authService.effectiveProjectRole(identity!, "project-b")).toBeNull();
    });

    it("returns null for a key that isn't a DB-backed key or a configured legacy key", async () => {
      expect(await ctx.authService.resolveIdentity({ apiKey: "totally-unknown" })).toBeNull();
    });
  });

  // Regression: with no DATABASE_URL configured, every store's DB-touching
  // methods throw XxxRequiresPostgresError rather than returning null.
  // resolveIdentity runs on every request now (sessionOrIdentityMiddleware,
  // every route) — if it let that propagate, the whole app 500s on every
  // single request whenever DATABASE_URL is unset (e.g. misconfiguration).
  // Uses the *real* stores (not the in-memory fakes, which never reproduce
  // this) constructed exactly like the container does when DATABASE_URL is
  // unset: with sql = undefined.
  describe("resolveIdentity — no DATABASE_URL configured", () => {
    const originalEnv = { ...process.env };
    let service: AuthService;

    beforeEach(() => {
      process.env = { ...originalEnv };
      delete process.env["PROJECT_API_KEYS"];
      delete process.env["ADMIN_API_KEY"];
      process.env["DASHBOARD_API_KEY"] = "local-dev";
      service = new AuthService(
        new UserStore(undefined),
        new SessionStore(undefined),
        new ApiKeyStore(undefined),
        new ProjectMemberStore(undefined),
        new OrganizationStore(undefined),
        new OrganizationMemberStore(undefined),
        new EvalProjectOrgStore(undefined),
      );
    });

    afterEach(() => {
      process.env = originalEnv;
    });

    it("still resolves the legacy DASHBOARD_API_KEY without touching Postgres", async () => {
      const identity = await service.resolveIdentity({ apiKey: "local-dev" });
      expect(identity?.isSiteAdmin).toBe(true);
    });

    it("returns null (not a thrown error) for a session cookie with no DB to check it against", async () => {
      await expect(service.resolveIdentity({ sessionToken: "whatever" })).resolves.toBeNull();
    });

    it("returns null (not a thrown error) for an unrecognized API key", async () => {
      await expect(service.resolveIdentity({ apiKey: "not-a-real-key" })).resolves.toBeNull();
    });
  });

  describe("effectiveProjectRole", () => {
    it("gives a site admin admin on every project", async () => {
      const role = await ctx.authService.effectiveProjectRole(
        { userId: null, isSiteAdmin: true, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
        "any-project",
      );
      expect(role).toBe("admin");
    });

    it("reflects real project membership for a non-admin user", async () => {
      await ctx.projectMemberStore.upsert("proj-a", "user-1", "member");
      const role = await ctx.authService.effectiveProjectRole(
        { userId: asUserId("user-1"), isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
        "proj-a",
      );
      expect(role).toBe("member");
    });

    it("treats an unrestricted API key as admin on any project", async () => {
      // A truly unrestricted key (both scopes null) is only produced by
      // resolveIdentity with isSiteAdmin: true — this exercises the same
      // fast path as the site-admin test above, confirming an api-key-
      // carrying identity gets it too, not just session identities.
      const role = await ctx.authService.effectiveProjectRole(
        { userId: null, isSiteAdmin: true, apiKeyId: "key-1", apiKeyProjectId: null, apiKeyOrgId: null },
        "proj-a",
      );
      expect(role).toBe("admin");
    });

    it("denies a project-scoped API key on a different project", async () => {
      const role = await ctx.authService.effectiveProjectRole(
        { userId: null, isSiteAdmin: false, apiKeyId: "key-1", apiKeyProjectId: "proj-a", apiKeyOrgId: null },
        "proj-b",
      );
      expect(role).toBeNull();
    });

    it("treats an org-scoped API key as admin on any project within its org", async () => {
      ctx.evalProjectOrgStore.setOrgForProject("proj-a", "org-a");
      const role = await ctx.authService.effectiveProjectRole(
        { userId: null, isSiteAdmin: false, apiKeyId: "key-1", apiKeyProjectId: null, apiKeyOrgId: "org-a" },
        "proj-a",
      );
      expect(role).toBe("admin");
    });

    it("denies an org-scoped API key on a project belonging to a different org", async () => {
      ctx.evalProjectOrgStore.setOrgForProject("proj-b", "org-b");
      const role = await ctx.authService.effectiveProjectRole(
        { userId: null, isSiteAdmin: false, apiKeyId: "key-1", apiKeyProjectId: null, apiKeyOrgId: "org-a" },
        "proj-b",
      );
      expect(role).toBeNull();
    });

    it("gives an org-admin admin on a project their org owns, with no project_members row", async () => {
      await ctx.organizationMemberStore.upsert("org-a", "user-1", "admin");
      ctx.evalProjectOrgStore.setOrgForProject("proj-a", "org-a");

      const role = await ctx.authService.effectiveProjectRole(
        { userId: asUserId("user-1"), isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
        "proj-a",
      );
      expect(role).toBe("admin");
    });

    it("does not extend a plain org member's role to the org's projects", async () => {
      await ctx.organizationMemberStore.upsert("org-a", "user-1", "member");
      ctx.evalProjectOrgStore.setOrgForProject("proj-a", "org-a");

      const role = await ctx.authService.effectiveProjectRole(
        { userId: asUserId("user-1"), isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
        "proj-a",
      );
      expect(role).toBeNull();
    });

    it("denies an org-admin on a project belonging to a different org", async () => {
      await ctx.organizationMemberStore.upsert("org-a", "user-1", "admin");
      ctx.evalProjectOrgStore.setOrgForProject("proj-b", "org-b");

      const role = await ctx.authService.effectiveProjectRole(
        { userId: asUserId("user-1"), isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
        "proj-b",
      );
      expect(role).toBeNull();
    });

    it("prefers a direct project_members role over the org-admin bypass", async () => {
      await ctx.organizationMemberStore.upsert("org-a", "user-1", "admin");
      ctx.evalProjectOrgStore.setOrgForProject("proj-a", "org-a");
      await ctx.projectMemberStore.upsert("proj-a", "user-1", "viewer");

      const role = await ctx.authService.effectiveProjectRole(
        { userId: asUserId("user-1"), isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
        "proj-a",
      );
      expect(role).toBe("viewer");
    });
  });

  describe("organizations", () => {
    it("creates an org and makes the creator its admin", async () => {
      const identity: AuthenticatedIdentity = {
        userId: asUserId("user-1"),
        isSiteAdmin: false,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };
      const org = await ctx.authService.createOrganization({ name: "Guepard" }, identity);
      expect(org.name).toBe("Guepard");
      expect(await ctx.organizationMemberStore.findRole(org.id, "user-1")).toBe("admin");
    });

    it("refuses to create an organization for an API-key-only identity", async () => {
      await expect(
        ctx.authService.createOrganization({ name: "Guepard" }, NOBODY),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("lists only the organizations a user belongs to, with their role", async () => {
      const identity: AuthenticatedIdentity = {
        userId: asUserId("user-1"),
        isSiteAdmin: false,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };
      const org = await ctx.authService.createOrganization({ name: "Guepard" }, identity);
      await ctx.organizationStore.create({ name: "Someone Else" });

      const mine = await ctx.authService.listMyOrganizations(identity);
      expect(mine).toEqual([{ ...org, role: "admin" }]);
    });

    it("returns no organizations for an API-key-only identity", async () => {
      const orgs = await ctx.authService.listMyOrganizations(NOBODY);
      expect(orgs).toEqual([]);
    });

    describe("listAccessibleProjectIds", () => {
      it("returns null (unrestricted) for a site admin", async () => {
        const ids = await ctx.authService.listAccessibleProjectIds({
          userId: null,
          isSiteAdmin: true,
          apiKeyId: null,
          apiKeyProjectId: null,
          apiKeyOrgId: null,
        });
        expect(ids).toBeNull();
      });

      it("combines a user's direct project memberships with every project owned by their orgs", async () => {
        await ctx.projectMemberStore.upsert("proj-direct", "user-1", "viewer");
        await ctx.organizationMemberStore.upsert("org-a", "user-1", "member");
        ctx.evalProjectOrgStore.setOrgForProject("proj-org-a-1", "org-a");
        ctx.evalProjectOrgStore.setOrgForProject("proj-org-a-2", "org-a");
        ctx.evalProjectOrgStore.setOrgForProject("proj-org-b", "org-b"); // not a member of org-b

        const ids = await ctx.authService.listAccessibleProjectIds({
          userId: asUserId("user-1"),
          isSiteAdmin: false,
          apiKeyId: null,
          apiKeyProjectId: null,
          apiKeyOrgId: null,
        });

        expect(new Set(ids)).toEqual(new Set(["proj-direct", "proj-org-a-1", "proj-org-a-2"]));
      });

      it("returns an empty list for a user with no memberships anywhere", async () => {
        const ids = await ctx.authService.listAccessibleProjectIds({
          userId: asUserId("lonely-user"),
          isSiteAdmin: false,
          apiKeyId: null,
          apiKeyProjectId: null,
          apiKeyOrgId: null,
        });
        expect(ids).toEqual([]);
      });

      it("restricts a project-scoped API key to just that project", async () => {
        const ids = await ctx.authService.listAccessibleProjectIds({
          userId: null,
          isSiteAdmin: false,
          apiKeyId: "key-1",
          apiKeyProjectId: "proj-a",
          apiKeyOrgId: null,
        });
        expect(ids).toEqual(["proj-a"]);
      });

      it("restricts an org-scoped API key to that org's projects", async () => {
        ctx.evalProjectOrgStore.setOrgForProject("proj-org-a-1", "org-a");
        ctx.evalProjectOrgStore.setOrgForProject("proj-org-b", "org-b");

        const ids = await ctx.authService.listAccessibleProjectIds({
          userId: null,
          isSiteAdmin: false,
          apiKeyId: "key-1",
          apiKeyProjectId: null,
          apiKeyOrgId: "org-a",
        });
        expect(ids).toEqual(["proj-org-a-1"]);
      });

      it("returns null (unrestricted) for a fully unrestricted legacy API key", async () => {
        const ids = await ctx.authService.listAccessibleProjectIds({
          userId: null,
          isSiteAdmin: true, // legacy unrestricted keys resolve isSiteAdmin true — see resolveIdentity
          apiKeyId: "legacy",
          apiKeyProjectId: null,
          apiKeyOrgId: null,
        });
        expect(ids).toBeNull();
      });
    });

    describe("effectiveOrgRole", () => {
      it("gives a site admin (instance operator) admin on every org", async () => {
        const role = await ctx.authService.effectiveOrgRole(
          { userId: null, isSiteAdmin: true, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
          "any-org",
        );
        expect(role).toBe("admin");
      });

      it("reflects real org membership for a non-admin user", async () => {
        await ctx.organizationMemberStore.upsert("org-a", "user-1", "member");
        const role = await ctx.authService.effectiveOrgRole(
          { userId: asUserId("user-1"), isSiteAdmin: false, apiKeyId: null, apiKeyProjectId: null, apiKeyOrgId: null },
          "org-a",
        );
        expect(role).toBe("member");
      });

      it("denies an API-key-only identity that isn't a site admin", async () => {
        const role = await ctx.authService.effectiveOrgRole(
          { userId: null, isSiteAdmin: false, apiKeyId: "key-1", apiKeyProjectId: null, apiKeyOrgId: null },
          "org-a",
        );
        expect(role).toBeNull();
      });

      it("gives an org-scoped API key admin on its own org", async () => {
        const role = await ctx.authService.effectiveOrgRole(
          { userId: null, isSiteAdmin: false, apiKeyId: "key-1", apiKeyProjectId: null, apiKeyOrgId: "org-a" },
          "org-a",
        );
        expect(role).toBe("admin");
      });

      it("denies an org-scoped API key on a different org", async () => {
        const role = await ctx.authService.effectiveOrgRole(
          { userId: null, isSiteAdmin: false, apiKeyId: "key-1", apiKeyProjectId: null, apiKeyOrgId: "org-a" },
          "org-b",
        );
        expect(role).toBeNull();
      });
    });
  });

  describe("authorization guards", () => {
    it("blocks a non-admin from creating an unrestricted API key", async () => {
      await expect(
        ctx.authService.createApiKey({ name: "ci" }, NOBODY),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("lets a project admin create a key scoped to their own project", async () => {
      await ctx.projectMemberStore.upsert("proj-a", "user-1", "admin");
      const identity: AuthenticatedIdentity = {
        userId: asUserId("user-1"),
        isSiteAdmin: false,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };

      const created = await ctx.authService.createApiKey(
        { name: "ci", projectId: "proj-a" },
        identity,
      );

      expect(created.key.projectId).toBe("proj-a");
    });

    it("blocks a non-admin from managing project membership", async () => {
      await expect(
        ctx.authService.addProjectMember("proj-a", "user-2", "member", NOBODY),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("blocks a non-site-admin from listing all users", async () => {
      await expect(ctx.authService.listUsers(NOBODY)).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("lets a user update their own profile but not grant themselves admin", async () => {
      const session = await ctx.authService.bootstrapFirstAdmin({
        email: "admin@example.com",
        password: "correct-horse",
      });
      // Create a second, non-admin user directly via the store to test self-service update.
      const plainUser = await ctx.userStore.create({
        email: "plain@example.com",
        password: "correct-horse",
        isSiteAdmin: false,
      });
      const selfIdentity: AuthenticatedIdentity = {
        userId: plainUser.id,
        isSiteAdmin: false,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };

      const updated = await ctx.authService.updateUser(
        plainUser.id,
        { email: "renamed@example.com", isSiteAdmin: true },
        selfIdentity,
      );

      expect(updated.email).toBe("renamed@example.com");
      expect(updated.isSiteAdmin).toBe(false); // silently dropped, not granted
      void session;
    });
  });

  describe("organization members", () => {
    it("lets an org admin invite an existing user by email", async () => {
      const admin = await ctx.userStore.create({
        email: "owner@example.com",
        password: "correct-horse",
        isSiteAdmin: false,
      });
      const invitee = await ctx.userStore.create({
        email: "teammate@example.com",
        password: "correct-horse",
        isSiteAdmin: false,
      });
      const org = await ctx.authService.createOrganization(
        { name: "Acme" },
        {
          userId: admin.id,
          isSiteAdmin: false,
          apiKeyId: null,
          apiKeyProjectId: null,
          apiKeyOrgId: null,
        },
      );
      const identity: AuthenticatedIdentity = {
        userId: admin.id,
        isSiteAdmin: false,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };

      const member = await ctx.authService.addOrganizationMember(
        org.id,
        { email: invitee.email, role: "member" },
        identity,
      );

      expect(member.email).toBe("teammate@example.com");
      expect(member.role).toBe("member");
      const listed = await ctx.authService.listOrganizationMembers(org.id, identity);
      expect(listed.map((item) => item.email).sort()).toEqual([
        "owner@example.com",
        "teammate@example.com",
      ]);
    });

    it("blocks demoting the last organization admin", async () => {
      const admin = await ctx.userStore.create({
        email: "owner@example.com",
        password: "correct-horse",
        isSiteAdmin: false,
      });
      const identity: AuthenticatedIdentity = {
        userId: admin.id,
        isSiteAdmin: false,
        apiKeyId: null,
        apiKeyProjectId: null,
        apiKeyOrgId: null,
      };
      const org = await ctx.authService.createOrganization({ name: "Acme" }, identity);

      await expect(
        ctx.authService.removeOrganizationMember(org.id, admin.id, identity),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
