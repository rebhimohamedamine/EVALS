import { beforeEach, describe, expect, it } from "vitest";
import { createOrganizationRoutes } from "../organization.controller";
import { createFakeAuthService } from "../../../application/__tests__/auth-fakes";

async function json(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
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
    const admin = await ctx.userStore.create({
      email: "key-admin@example.com",
      password: "correct-horse",
      isSiteAdmin: true,
    });
    const integrator = await ctx.apiKeyStore.create({
      name: "integrator",
      projectId: null,
      orgId: null,
      createdBy: admin.id,
    });

    const response = await app.request("/organizations", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${integrator.secret}`,
      },
      body: JSON.stringify({ name: "Guepard" }),
    });
    expect(response.status).toBe(403);
  });

  it("lists members after creating an org and adding another user by email", async () => {
    const founder = await ctx.userStore.create({
      email: "founder@example.com",
      password: "correct-horse",
      isSiteAdmin: false,
    });
    const teammate = await ctx.userStore.create({
      email: "teammate@example.com",
      password: "correct-horse",
      isSiteAdmin: false,
    });
    const session = await ctx.sessionStore.create(founder.id);
    const cookie = `qwery_session=${session.token}`;

    const createRes = await app.request("/organizations", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "Guepard" }),
    });
    const org = await json(createRes);

    const addRes = await app.request(`/organizations/${org.id}/members`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ email: teammate.email, role: "member" }),
    });
    expect(addRes.status).toBe(201);

    const listRes = await app.request(`/organizations/${org.id}/members`, { headers: { cookie } });
    expect(listRes.status).toBe(200);
    const { members } = await json(listRes);
    expect(members).toHaveLength(2);

    const renameRes = await app.request(`/organizations/${org.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: "Guepard Labs" }),
    });
    expect(renameRes.status).toBe(200);
    expect((await json(renameRes)).name).toBe("Guepard Labs");
  });
});
