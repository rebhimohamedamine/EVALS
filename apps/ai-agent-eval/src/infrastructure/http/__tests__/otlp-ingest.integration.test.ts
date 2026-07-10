import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";
import { JOB_HANDLERS } from "../../queue/job-handlers";
import { getJsonFileQueueStore } from "../../queue/queue.client";
import { JOB_NAMES } from "../../queue/queue.types";

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../otel/__fixtures__",
);

describe("OTLP ingest integration", () => {
  let tempDir: string;
  let app: Hono;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "qwery-eval-phase2-otlp-"));
    process.env = {
      ...originalEnv,
      DASHBOARD_API_KEY: "local-dev",
      DATA_DIR: tempDir,
      DASHBOARD_CACHE_TTL_MS: "0",
    };
    delete process.env.DATABASE_URL;
    vi.resetModules();
    const { createApp } = await import("../../../server");
    app = createApp();
  }, 30_000);

  afterAll(async () => {
    process.env = originalEnv;
    await rm(tempDir, { recursive: true, force: true });
  });

  async function processNextQueueJob() {
    const queue = getJsonFileQueueStore();
    const job = await queue.claimNext();
    if (!job) throw new Error("Expected queued job");
    const handler = JOB_HANDLERS[job.name as keyof typeof JOB_HANDLERS];
    await handler(job.payload as never);
    await queue.complete(job.id);
    return job;
  }

  it("accepts OTLP JSON, queues ingest, and exposes trace on dashboard with cost", async () => {
    const body = readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8");
    const headers = {
      Authorization: "Bearer local-dev",
      "Content-Type": "application/json",
    };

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
    expect(job.payload).toMatchObject({ apiKeyId: expect.any(String) });
    expect("apiKey" in (job.payload as Record<string, unknown>)).toBe(false);

    const listResponse = await app.request(
      "/dashboard/api/traces?projectId=demo&lookback=all",
      { headers },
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
  });

  it("accepts x-api-key header for OTLP ingest", async () => {
    const body = readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8");
    const response = await app.request("/v1/traces", {
      method: "POST",
      headers: {
        "x-api-key": "local-dev",
        "Content-Type": "application/json",
      },
      body,
    });
    expect(response.status).toBe(202);
  });
});
