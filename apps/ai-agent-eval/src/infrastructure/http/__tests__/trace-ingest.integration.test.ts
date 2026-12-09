import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import type { Hono } from "hono";
import { stopPgBoss } from "../../queue/pg-boss-queue";
import {
  createEphemeralTestDatabase,
  type EphemeralTestDatabase,
} from "../../persistence/__tests__/ephemeral-test-database";
import {
  bootstrapIntegrationAuth,
  bearerHeaders,
} from "./integration-auth";

// Needs a real, reachable Postgres (see ephemeral-test-database.ts); skip
// rather than crash when DATABASE_URL isn't configured (e.g. plain CI).
describe.skipIf(!process.env["DATABASE_URL"])("trace ingest integration", () => {
  let testDb: EphemeralTestDatabase;
  let app: Hono;
  let integratorKey: string;
  let sessionCookie: string;
  const originalEnv = { ...process.env };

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
    sessionCookie = boot.sessionCookie;
  }, 90_000);

  beforeEach(() => {
    delete process.env.PROJECT_API_KEYS;
  });

  afterEach(async () => {
    process.env.PROJECT_API_KEYS = originalEnv.PROJECT_API_KEYS;
  });

  afterAll(async () => {
    await stopPgBoss();
    await testDb.drop();
    process.env = originalEnv;
  }, 30_000);

  it("rejects unauthenticated dashboard reads", async () => {
    const response = await app.request("/dashboard/api/traces");
    expect(response.status).toBe(401);
  });

  it("creates a trace and lists it on the dashboard for project demo", async () => {
    const headers = bearerHeaders(integratorKey);

    const createResponse = await app.request("/traces", {
      method: "POST",
      headers,
      body: JSON.stringify({
        projectId: "demo",
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "hello",
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as { id: string };

    const completeResponse = await app.request(`/traces/${created.id}/complete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ output: "world" }),
    });
    expect(completeResponse.status).toBe(200);

    const listResponse = await app.request(
      "/dashboard/api/traces?projectId=demo&lookback=all",
      { headers: { cookie: sessionCookie } },
    );
    expect(listResponse.status).toBe(200);
    const payload = (await listResponse.json()) as {
      traces: Array<{ traceId: string; inputValue: string }>;
    };
    expect(payload.traces.some((trace) => trace.traceId === created.id)).toBe(
      true,
    );
  });

  it("returns forbidden when a project-scoped key requests another project", async () => {
    const scopedRes = await app.request("/auth/api-keys", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: sessionCookie,
      },
      body: JSON.stringify({
        name: "project-a-only",
        projectId: "project-a",
      }),
    });
    expect(scopedRes.status).toBe(201);
    const scoped = (await scopedRes.json()) as { secret: string };

    const response = await app.request(
      "/dashboard/api/traces?projectId=project-b&lookback=all",
      { headers: { Authorization: `Bearer ${scoped.secret}` } },
    );
    expect(response.status).toBe(403);
  });

  it("lists traces ingested with a platform key on the dashboard for the same project", async () => {
    const ingestHeaders = bearerHeaders(integratorKey);

    const createResponse = await app.request("/traces", {
      method: "POST",
      headers: ingestHeaders,
      body: JSON.stringify({
        projectId: "demo",
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "platform key ingest",
      }),
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as { id: string };

    await app.request(`/traces/${created.id}/complete`, {
      method: "POST",
      headers: ingestHeaders,
      body: JSON.stringify({ output: "done" }),
    });

    const sql = postgres(process.env.DATABASE_URL!);
    await sql`
      UPDATE traces
      SET api_key = ${"platform-org-key"}
      WHERE id = ${created.id}
    `;
    await sql.end({ timeout: 5 });

    const listResponse = await app.request(
      "/dashboard/api/traces?projectId=demo&lookback=all",
      { headers: { cookie: sessionCookie } },
    );
    expect(listResponse.status).toBe(200);
    const payload = (await listResponse.json()) as {
      traces: Array<{ traceId: string; inputValue: string }>;
    };
    expect(payload.traces.some((trace) => trace.traceId === created.id)).toBe(
      true,
    );
  });
});
