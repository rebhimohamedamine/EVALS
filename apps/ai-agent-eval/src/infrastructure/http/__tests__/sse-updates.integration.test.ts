import { mkdtemp, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";
import {
  publishDashboardEvent,
  subscribeDashboardEvents,
} from "../../events/dashboard-event-bus";
import { JOB_HANDLERS } from "../../queue/job-handlers";
import { getJsonFileQueueStore } from "../../queue/queue.client";

const fixtureDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../otel/__fixtures__",
);

describe("dashboard SSE integration", () => {
  let tempDir: string;
  let app: Hono;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "qwery-eval-phase2-sse-"));
    process.env = {
      ...originalEnv,
      DASHBOARD_API_KEY: "local-dev",
      DATA_DIR: tempDir,
      DASHBOARD_CACHE_TTL_MS: "0",
      SSE_HEARTBEAT_MS: "60000",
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

  it("returns an SSE stream for authenticated clients", async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 500);
    try {
      const response = await app.request(
        "/dashboard/api/events?projectId=demo&apiKey=local-dev",
        { signal: controller.signal },
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message.toLowerCase()).toMatch(/abort|cancel/);
    } finally {
      clearTimeout(timeout);
    }
  });

  it("publishes trace.completed events in-process", async () => {
    const received: unknown[] = [];
    const unsubscribe = subscribeDashboardEvents({
      projectId: "demo",
      listener: (event) => received.push(event),
    });

    publishDashboardEvent({
      type: "trace.completed",
      projectId: "demo",
      traceId: "trace-123",
      status: "completed",
      costUsd: 0.001,
    });

    expect(received).toEqual([
      expect.objectContaining({
        type: "trace.completed",
        traceId: "trace-123",
      }),
    ]);
    unsubscribe();
  });

  it("completes SDK trace and exposes cost on dashboard", async () => {
    const headers = {
      Authorization: "Bearer local-dev",
      "Content-Type": "application/json",
    };

    const createResponse = await app.request("/traces", {
      method: "POST",
      headers,
      body: JSON.stringify({
        projectId: "demo",
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "hello sdk",
      }),
    });
    const created = (await createResponse.json()) as { id: string };

    await app.request(`/traces/${created.id}/steps`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: "llm_call",
        name: "gpt-5-mini",
        input: "hello sdk",
        output: "world sdk",
        latencyMs: 50,
        tokenUsage: {
          promptTokens: 100,
          completionTokens: 50,
          totalTokens: 150,
        },
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
      }),
    });

    await app.request(`/traces/${created.id}/complete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ output: "world sdk" }),
    });

    const listResponse = await app.request(
      "/dashboard/api/traces?projectId=demo&lookback=all",
      { headers },
    );
    const payload = (await listResponse.json()) as {
      traces: Array<{ traceId: string; cost: { usd: number | null } }>;
    };
    const trace = payload.traces.find((entry) => entry.traceId === created.id);
    expect(trace?.cost.usd).toBeGreaterThan(0);
  });

  it("processes queued OTLP ingest job from fixture", async () => {
    const body = readFileSync(join(fixtureDir, "sample-otlp-traces.json"), "utf8");
    const ingestResponse = await app.request("/v1/traces", {
      method: "POST",
      headers: {
        Authorization: "Bearer local-dev",
        "Content-Type": "application/json",
      },
      body,
    });
    expect(ingestResponse.status).toBe(202);

    const queue = getJsonFileQueueStore();
    const job = await queue.claimNext();
    expect(job?.name).toBe("trace.ingest.otlp");
    await JOB_HANDLERS["trace.ingest.otlp"](job!.payload as never);
    await queue.complete(job!.id);
  });
});
