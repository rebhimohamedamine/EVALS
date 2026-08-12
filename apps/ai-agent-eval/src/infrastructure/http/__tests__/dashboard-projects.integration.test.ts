import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";
import postgres from "postgres";
import { stopPgBoss } from "../../queue/pg-boss-queue";
import {
  createEphemeralTestDatabase,
  type EphemeralTestDatabase,
} from "../../persistence/__tests__/ephemeral-test-database";

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Expected a Set-Cookie header");
  return setCookie.split(";")[0] as string; // "qwery_session=<token>"
}

async function json(response: Response): Promise<any> {
  return response.json();
}

describe("dashboard projects — organization lockdown", () => {
  let testDb: EphemeralTestDatabase;
  let sql: postgres.Sql;
  let app: Hono;
  const originalEnv = { ...process.env };

  // Simulates the real production state after the org migration's backfill:
  // an org that already owns projects under the legacy "local-dev" key.
  let guepardOrgId: string;

  beforeAll(async () => {
    testDb = await createEphemeralTestDatabase();
    process.env = {
      ...originalEnv,
      DASHBOARD_API_KEY: "local-dev",
      DATABASE_URL: testDb.databaseUrl,
    };
    delete process.env.PROJECT_API_KEYS;
    vi.resetModules();
    const { createApp } = await import("../../../server");
    app = createApp();

    sql = postgres(testDb.databaseUrl, { max: 1 });
    const [org] = await sql<{ id: string }[]>`
      SELECT id FROM organizations WHERE LOWER(name) = 'guepard' LIMIT 1
    `;
    guepardOrgId = org!.id;
    await sql`
      INSERT INTO eval_projects (api_key, id, name, description, bookmarked, org_id, created_at, updated_at)
      VALUES ('local-dev', 'pre-existing', 'Pre Existing', '', false, ${guepardOrgId}, NOW(), NOW())
    `;
  }, 90_000);

  afterAll(async () => {
    await sql.end();
    await stopPgBoss();
    await testDb.drop();
    process.env = originalEnv;
  }, 30_000);

  it("lets the legacy local-dev key create a project with no orgId, inferring it from prior projects", async () => {
    const response = await app.request("/dashboard/api/projects", {
      method: "POST",
      headers: { Authorization: "Bearer local-dev", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "New Via Local Dev" }),
    });
    expect(response.status).toBe(200);

    const [row] = await sql<{ org_id: string }[]>`
      SELECT org_id FROM eval_projects WHERE api_key = 'local-dev' AND id = 'new-via-local-dev'
    `;
    expect(row?.org_id).toBe(guepardOrgId);
  }, 20_000);

  it("refuses a session user with zero organizations, with a 400 asking them to create one", async () => {
    const signupRes = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "orgless@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(signupRes);

    const response = await app.request("/dashboard/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ name: "Should Not Exist" }),
    });
    expect(response.status).toBe(400);
  }, 20_000);

  it("lets a session user create a project once they have their own organization, scoped to it", async () => {
    const signupRes = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "founder@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(signupRes);

    const orgRes = await app.request("/auth/organizations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ name: "Founder Org" }),
    });
    expect(orgRes.status).toBe(201);
    const org = await json(orgRes);

    const response = await app.request("/dashboard/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ name: "Founder Project" }),
    });
    expect(response.status).toBe(200);

    const [row] = await sql<{ org_id: string; api_key: string }[]>`
      SELECT org_id, api_key FROM eval_projects WHERE id = 'founder-project'
    `;
    expect(row?.org_id).toBe(org.id);
    // No Authorization header was sent — the api_key column falls back to
    // the configured dashboard key for a pure session-cookie caller.
    expect(row?.api_key).toBe("local-dev");
  }, 20_000);

  it("rejects a non-admin, non-member session user passing another org's id explicitly", async () => {
    const signupRes = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "outsider@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(signupRes);

    const response = await app.request("/dashboard/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ name: "Trespassing Project", orgId: guepardOrgId }),
    });
    expect(response.status).toBe(403);
  }, 20_000);

  it("lets the operator (unrestricted) key create a project under an explicit orgId for a different org", async () => {
    const signupRes = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "second-founder@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(signupRes);
    const orgRes = await app.request("/auth/organizations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ name: "Second Org" }),
    });
    const secondOrg = await json(orgRes);

    const response = await app.request("/dashboard/api/projects", {
      method: "POST",
      headers: { Authorization: "Bearer local-dev", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Operator Placed Project", orgId: secondOrg.id }),
    });
    expect(response.status).toBe(200);

    const [row] = await sql<{ org_id: string }[]>`
      SELECT org_id FROM eval_projects WHERE id = 'operator-placed-project'
    `;
    expect(row?.org_id).toBe(secondOrg.id);
  }, 20_000);

  it("GET /api/projects?orgId= only returns that org's projects, even though other orgs share the same api_key", async () => {
    // By this point the local-dev key owns projects across at least two
    // orgs (Guepard, from beforeAll + the first test; "Second Org", from
    // the operator-placed-project test above) — exactly the cross-org
    // leak scenario an unscoped query would expose.
    const response = await app.request(
      `/dashboard/api/projects?orgId=${guepardOrgId}&lookback=all`,
      { headers: { Authorization: "Bearer local-dev" } },
    );
    expect(response.status).toBe(200);
    const { projects } = (await json(response)) as { projects: Array<{ projectId: string }> };
    const ids = projects.map((p) => p.projectId);
    expect(ids).toEqual(expect.arrayContaining(["pre-existing", "new-via-local-dev"]));
    expect(ids).not.toContain("operator-placed-project");
  }, 20_000);

  it("GET /api/projects with no orgId — the real Sidebar call — never leaks another org's projects to a fresh org with none of its own", async () => {
    // By this point the local-dev key's bucket spans several unrelated
    // orgs' projects (Guepard, Second Org, ...). A brand-new org's session
    // user hitting the exact endpoint the dashboard Sidebar calls (no
    // explicit orgId) must see only its own — empty — project list, not
    // whatever the shared api_key bucket happens to contain.
    const signupRes = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "new-visitor@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(signupRes);
    const orgRes = await app.request("/auth/organizations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ name: "New Visitor Org" }),
    });
    expect(orgRes.status).toBe(201);

    const response = await app.request("/dashboard/api/projects?lookback=all", {
      headers: { cookie },
    });
    expect(response.status).toBe(200);
    const { projects } = (await json(response)) as { projects: Array<{ projectId: string }> };
    expect(projects).toEqual([]);
  }, 20_000);

  it("GET /api/projects with no orgId returns a member's own org's projects, derived from real membership rather than the shared api_key", async () => {
    const signupRes = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "guepard-member@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(signupRes);
    const [user] = await sql<{ id: string }[]>`
      SELECT id FROM users WHERE email = 'guepard-member@example.com'
    `;
    await sql`
      INSERT INTO organization_members (org_id, user_id, role)
      VALUES (${guepardOrgId}, ${user!.id}, 'member')
    `;

    const response = await app.request("/dashboard/api/projects?lookback=all", {
      headers: { cookie },
    });
    expect(response.status).toBe(200);
    const { projects } = (await json(response)) as { projects: Array<{ projectId: string }> };
    const ids = projects.map((p) => p.projectId);
    expect(ids).toEqual(expect.arrayContaining(["pre-existing", "new-via-local-dev"]));
    expect(ids).not.toContain("operator-placed-project");
  }, 20_000);
});
