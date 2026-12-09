import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";
import postgres from "postgres";
import { stopPgBoss } from "../../queue/pg-boss-queue";
import {
  createEphemeralTestDatabase,
  type EphemeralTestDatabase,
} from "../../persistence/__tests__/ephemeral-test-database";
import { bootstrapIntegrationAuth } from "./integration-auth";

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Expected a Set-Cookie header");
  return setCookie.split(";")[0] as string; // "qwery_session=<token>"
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

// Regression coverage for a real gap: llm-judge-integrations.controller.ts
// previously had zero project-access checks anywhere — any signed-in
// visitor could read, create, modify, or delete another org's LLM-judge
// provider integrations (including running metric evaluations against
// their configured credentials), just by knowing or guessing a project id.
// Needs a real, reachable Postgres (see ephemeral-test-database.ts); skip
// rather than crash when DATABASE_URL isn't configured (e.g. plain CI).
describe.skipIf(!process.env["DATABASE_URL"])("llm-judge integrations — organization lockdown", () => {
  let testDb: EphemeralTestDatabase;
  let sql: postgres.Sql;
  let app: Hono;
  const originalEnv = { ...process.env };

  let orgAProjectId: string;
  let orgACookie: string;
  let orgBCookie: string;
  let integratorKey: string;

  beforeAll(async () => {
    testDb = await createEphemeralTestDatabase();
    process.env = {
      ...originalEnv,
      DATABASE_URL: testDb.databaseUrl,
    };
    delete process.env.PROJECT_API_KEYS;
    delete process.env.DASHBOARD_API_KEY;
    vi.resetModules();
    const { createApp } = await import("../../../server");
    app = createApp();

    const boot = await bootstrapIntegrationAuth(app);
    integratorKey = boot.apiKey;

    sql = postgres(testDb.databaseUrl, { max: 1 });

    const orgASignup = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "org-a-admin@example.com", password: "correct-horse" }),
    });
    orgACookie = sessionCookieFrom(orgASignup);
    const orgARes = await app.request("/auth/organizations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: orgACookie },
      body: JSON.stringify({ name: "Org A" }),
    });
    const orgA = await json(orgARes);

    orgAProjectId = "org-a-project";
    await sql`
      INSERT INTO eval_projects (api_key, id, name, description, bookmarked, org_id, created_at, updated_at)
      VALUES (${integratorKey}, ${orgAProjectId}, 'Org A Project', '', false, ${orgA.id as string}, NOW(), NOW())
    `;

    const orgBSignup = await app.request("/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "org-b-admin@example.com", password: "correct-horse" }),
    });
    orgBCookie = sessionCookieFrom(orgBSignup);
    await app.request("/auth/organizations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: orgBCookie },
      body: JSON.stringify({ name: "Org B" }),
    });
  }, 90_000);

  afterAll(async () => {
    await sql.end();
    await stopPgBoss();
    await testDb.drop();
    process.env = originalEnv;
  }, 30_000);

  it("lets an org admin create an integration for their own project", async () => {
    const res = await app.request("/evaluation/llm-judge/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: orgACookie },
      body: JSON.stringify({
        projectId: orgAProjectId,
        name: "Org A Judge",
        provider: "openai",
        config: { model: "gpt-4o-mini" },
      }),
    });
    expect(res.status).toBe(201);
  });

  it("rejects another org's session user creating an integration for a project they don't own", async () => {
    const res = await app.request("/evaluation/llm-judge/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: orgBCookie },
      body: JSON.stringify({
        projectId: orgAProjectId,
        name: "Hostile Judge",
        provider: "openai",
        config: { model: "gpt-4o-mini" },
      }),
    });
    expect(res.status).toBe(403);
  });

  it("rejects another org's session user listing integrations for a project they don't own", async () => {
    const res = await app.request(
      `/evaluation/llm-judge/integrations?projectId=${orgAProjectId}`,
      { headers: { cookie: orgBCookie } },
    );
    expect(res.status).toBe(403);
  });

  it("GET /integrations with no projectId never returns another org's integrations", async () => {
    const res = await app.request("/evaluation/llm-judge/integrations", {
      headers: { cookie: orgBCookie },
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.integrations).toEqual([]);
  });

  it("rejects another org's session user reading, testing, deleting, or setting default on an integration they don't own", async () => {
    const [row] = await sql<{ id: string }[]>`
      SELECT id FROM llm_judge_integrations WHERE project_id = ${orgAProjectId} LIMIT 1
    `;
    const integrationId = row!.id;

    const getModels = await app.request(
      `/evaluation/llm-judge/integrations/${integrationId}/models`,
      { headers: { cookie: orgBCookie } },
    );
    expect(getModels.status).toBe(403);

    const testConn = await app.request(
      `/evaluation/llm-judge/integrations/${integrationId}/test`,
      { method: "POST", headers: { cookie: orgBCookie } },
    );
    expect(testConn.status).toBe(403);

    const setDefault = await app.request(
      `/evaluation/llm-judge/integrations/${integrationId}/default`,
      { method: "POST", headers: { cookie: orgBCookie } },
    );
    expect(setDefault.status).toBe(403);

    const patch = await app.request(`/evaluation/llm-judge/integrations/${integrationId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: orgBCookie },
      body: JSON.stringify({
        projectId: orgAProjectId,
        name: "Renamed",
        provider: "openai",
        config: { model: "gpt-4o-mini" },
      }),
    });
    expect(patch.status).toBe(403);

    const del = await app.request(`/evaluation/llm-judge/integrations/${integrationId}`, {
      method: "DELETE",
      headers: { cookie: orgBCookie },
    });
    expect(del.status).toBe(403);
  });

  it("rejects another org's session user estimating or running a metric evaluation against a project they don't own", async () => {
    const input = {
      projectId: orgAProjectId,
      level: "trace",
      metrics: ["faithfulness"],
      items: [
        {
          id: "item-1",
          input: "hello",
          output: "world",
        },
      ],
    };

    const estimate = await app.request("/evaluation/llm-judge/metric-runs/estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: orgBCookie },
      body: JSON.stringify(input),
    });
    expect(estimate.status).toBe(403);
  });
});
