import { beforeEach, describe, expect, it } from "vitest";
import { createOrganizationRoutes } from "../organization.controller";
import { createFakeAuthService } from "../../../application/__tests__/auth-fakes";

async function json(response: Response): Promise<any> {
  return response.json();
}

describe("organization.controller", () => {
  let ctx: ReturnType<typeof createFakeAuthService>;
  let app: ReturnType<typeof createOrganizationRoutes>;

  beforeEach(() => {
    ctx = createFakeAuthService();
    app = createOrganizationRoutes(ctx.authService);
  });

  it("rejects unauthenticated requests", async () => {
    const response = await app.request("/organizations");
    expect(response.status).toBe(401);
  });

  it("creates an organization for a signed-in user and lists it back with their role", async () => {
    const user = await ctx.userStore.create({
      email: "founder@example.com",
      password: "correct-horse",
      isSiteAdmin: false,
    });
    const session = await ctx.sessionStore.create(user.id);
    const cookie = `qwery_session=${session.token}`;

    const createRes = await app.request("/organizations", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "Guepard" }),
    });
    expect(createRes.status).toBe(201);
    const org = await json(createRes);
    expect(org.name).toBe("Guepard");

    const listRes = await app.request("/organizations", { headers: { cookie } });
    expect(listRes.status).toBe(200);
    const { organizations } = await json(listRes);
    expect(organizations).toEqual([{ ...org, role: "admin" }]);
  });

  it("returns an empty list for a user with no organizations", async () => {
    const user = await ctx.userStore.create({
      email: "nobody@example.com",
      password: "correct-horse",
      isSiteAdmin: false,
    });
    const session = await ctx.sessionStore.create(user.id);

    const response = await app.request("/organizations", {
      headers: { cookie: `qwery_session=${session.token}` },
    });
    expect(response.status).toBe(200);
    expect((await json(response)).organizations).toEqual([]);
  });

  it("rejects org creation from an API-key-only identity (no personal userId to attach it to)", async () => {
    // "local-dev" is the default DASHBOARD_API_KEY, resolved via the legacy
    // env-var fallback even in this fake-store context (project-scope.ts
    // reads process.env directly) — it authenticates fine but carries no
    // userId, so createOrganization has no user to make the admin.
    const response = await app.request("/organizations", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer local-dev" },
      body: JSON.stringify({ name: "Guepard" }),
    });
    expect(response.status).toBe(403);
  });
});
