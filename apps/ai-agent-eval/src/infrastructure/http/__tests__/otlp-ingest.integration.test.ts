import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";
import { JOB_HANDLERS } from "../../queue/job-handlers";
import { JOB_NAMES } from "../../queue/queue.types";
import {
  completePgBossJob,
  fetchNextPgBossJob,
  stopPgBoss,
} from "../../queue/pg-boss-queue";
import {
  createEphemeralTestDatabase,
  type EphemeralTestDatabase,
} from "../../persistence/__tests__/ephemeral-test-database";
import {
  bootstrapIntegrationAuth,
  bearerHeaders,
} from "./integration-auth";

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../otel/__fixtures__",
);

// Needs a real, reachable Postgres (see ephemeral-test-database.ts); skip
// rather than crash when DATABASE_URL isn't configured (e.g. plain CI).
describe.skipIf(!process.env["DATABASE_URL"])("OTLP ingest integration", () => {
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
      DASHBOARD_CACHE_TTL_MS: "0",
    };
    delete process.env.DASHBOARD_API_KEY;
    vi.resetModules();
    const { createApp } = await import("../../../server");
    app = createApp();
    const boot = await bootstrapIntegrationAuth(app);
    integratorKey = boot.apiKey;
    sessionCookie = boot.sessionCookie;
  }, 60_000);

  afterAll(async () => {
    await stopPgBoss();
    await testDb.drop();
    process.env = originalEnv;
  });

  async function processNextQueueJob() {
    const job = await fetchNextPgBossJob(JOB_NAMES.TRACE_INGEST_OTLP);
    if (!job) throw new Error("Expected queued job");
    const handler = JOB_HANDLERS[JOB_NAMES.TRACE_INGEST_OTLP];
    await handler(job.payload as never);
    await completePgBossJob(JOB_NAMES.TRACE_INGEST_OTLP, job.id);
    return { name: JOB_NAMES.TRACE_INGEST_OTLP, payload: job.payload };
  }

  it("accepts OTLP JSON, queues ingest, and exposes trace on dashboard with cost", async () => {
    const body = readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8");
    const headers = bearerHeaders(integratorKey);

    const ingestResponse = await app.request("/v1/traces", {
      method: "POST",
      headers,
      body,
    });
    expect(ingestResponse.status).toBe(202);
    const queued = (await ingestResponse.json()) as { status: string; jobId: string };
    expect(queued.status).toBe("queued");
    expect(queued.jobId).toBeTruthy();

    const job = await processNextQueueJob();
    expect(job.name).toBe(JOB_NAMES.TRACE_INGEST_OTLP);
    expect(job.payload).toMatchObject({ apiKey: expect.any(String) });

    const listResponse = await app.request(
      "/dashboard/api/traces?projectId=demo&lookback=all",
      { headers: { cookie: sessionCookie } },
    );
    expect(listResponse.status).toBe(200);
    const payload = (await listResponse.json()) as {
      traces: Array<{
        inputValue: string;
        tokens: { total: number };
        cost: { usd: number | null };
      }>;
    };
    expect(payload.traces.some((trace) => trace.inputValue.includes("hello otlp"))).toBe(
      true,
    );
    const imported = payload.traces.find((trace) =>
      trace.inputValue.includes("hello otlp"),
    );
    expect(imported?.tokens.total).toBe(150);
    expect(imported?.cost.usd).toBeGreaterThan(0);
  }, 20_000);

  it("accepts x-api-key header for OTLP ingest", async () => {
    const body = readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8");
    const response = await app.request("/v1/traces", {
      method: "POST",
      headers: {
        "x-api-key": integratorKey,
        "Content-Type": "application/json",
      },
      body,
    });
    expect(response.status).toBe(202);
  });
});
