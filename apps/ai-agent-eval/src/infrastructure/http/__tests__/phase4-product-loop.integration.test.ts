import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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
import { bearerHeaders, bootstrapIntegrationAuth } from "./integration-auth";

async function claimNextJob() {
  for (const name of Object.values(JOB_NAMES)) {
    const job = await fetchNextPgBossJob(name);
    if (job) return { name, id: job.id, payload: job.payload };
  }
  return null;
}

async function drainAllQueuedJobs() {
  while (true) {
    const job = await claimNextJob();
    if (!job) break;
    await JOB_HANDLERS[job.name as keyof typeof JOB_HANDLERS](job.payload as never);
    await completePgBossJob(job.name, job.id);
  }
}

// Needs a real, reachable Postgres (see ephemeral-test-database.ts); skip
// rather than crash when DATABASE_URL isn't configured (e.g. plain CI).
describe.skipIf(!process.env["DATABASE_URL"])("Phase 4 product loop integration", () => {
  let testDb: EphemeralTestDatabase;
  let app: Hono;
  let waitForPendingAlertEvaluations: () => Promise<void>;
  let integratorKey: string;
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    testDb = await createEphemeralTestDatabase();
    process.env = {
      ...originalEnv,
      DATABASE_URL: testDb.databaseUrl,
    };
    delete process.env.DASHBOARD_API_KEY;
    vi.resetModules();
    const { createApp } = await import("../../../server");
    ({ waitForPendingAlertEvaluations } = await import(
      "../../monitors/monitor-trace-listener"
    ));
    app = createApp();
    const boot = await bootstrapIntegrationAuth(app);
    integratorKey = boot.apiKey;
  }, 60_000);

  function headers() {
    return bearerHeaders(integratorKey);
  }

  afterAll(async () => {
    await stopPgBoss();
    await testDb.drop();
    process.env = originalEnv;
  });

  it("creates a monitor and evaluates a completed trace via queue", async () => {
    const monitorResponse = await app.request("/evaluation/monitors", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        streamId: "default",
        name: "quality-gate",
        rubricId: "trace_metrics_v1",
        sampleRate: 1,
        enabled: true,
      }),
    });
    expect(monitorResponse.status).toBe(201);
    const { monitor } = (await monitorResponse.json()) as {
      monitor: { id: string };
    };

    const createResponse = await app.request("/traces", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "monitor me",
      }),
    });
    const created = (await createResponse.json()) as { id: string };

    await app.request(`/traces/${created.id}/complete`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ output: "done" }),
    });

    const job = await fetchNextPgBossJob(JOB_NAMES.MONITOR_EVAL);
    expect(job).not.toBeNull();
    expect(job?.payload).toMatchObject({ apiKey: expect.any(String) });
    await JOB_HANDLERS[JOB_NAMES.MONITOR_EVAL](job!.payload as never);
    await completePgBossJob(JOB_NAMES.MONITOR_EVAL, job!.id);

    const resultsResponse = await app.request(
      `/evaluation/monitors/${monitor.id}/results`,
      { headers: headers() },
    );
    expect(resultsResponse.status).toBe(200);
    const resultsPayload = (await resultsResponse.json()) as {
      results: Array<{ traceId: string; score: number }>;
    };
    expect(resultsPayload.results.some((row) => row.traceId === created.id)).toBe(
      true,
    );
  }, 20_000);

  it("runs a multi-turn simulation and returns a traced verdict", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://mock-agent.test/chat")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { message?: string };
        return new Response(
          JSON.stringify({
            output: `tool_call lookup: ${body.message ?? ""}`,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const response = await app.request("/evaluation/simulations/run", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        scenarioDescription: "Help the user plan a database migration",
        criteria: [{ id: "helpful", description: "Provides actionable migration steps" }],
        target: { kind: "url", url: "https://mock-agent.test/chat" },
        maxTurns: 3,
      }),
    });

    fetchMock.mockRestore();
    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      simulation: {
        traceId: string;
        turns: Array<{ toolCalls: unknown[] }>;
        stopReason: string;
        verdict: { passed: boolean; score: number };
      };
    };
    expect(payload.simulation.turns.length).toBeGreaterThan(0);
    expect(payload.simulation.turns.length).toBeLessThanOrEqual(3);
    expect(payload.simulation.stopReason).toBeTruthy();
    expect(payload.simulation.turns.some((turn) => turn.toolCalls.length > 0)).toBe(
      true,
    );
    expect(typeof payload.simulation.verdict.score).toBe("number");

    const traceResponse = await app.request(`/traces/${payload.simulation.traceId}`, {
      headers: headers(),
    });
    expect(traceResponse.status).toBe(200);
    const trace = (await traceResponse.json()) as {
      steps: Array<{ type: string }>;
    };
    expect(trace.steps.some((step) => step.type === "llm_call")).toBe(true);
    expect(trace.steps.some((step) => step.type === "tool_call")).toBe(true);
  });

  it("fires an alert webhook when monitor score is below threshold", async () => {
    const webhookCalls: unknown[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "https://hooks.test/alert") {
        webhookCalls.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response("ok", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const ruleResponse = await app.request("/alerts/rules", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        streamId: "default",
        name: "low-score",
        severity: "warning",
        windowMinutes: 5,
        enabled: true,
        triggerType: "eval.score.below",
        scoreThreshold: 0.9,
        webhookUrl: "https://hooks.test/alert",
        conditions: [
          {
            metric: "correctness",
            level: "trace",
            aggregation: "average",
            operator: "lt",
            threshold: 0.9,
          },
        ],
      }),
    });
    expect(ruleResponse.status).toBe(201);

    const monitorResponse = await app.request("/evaluation/monitors", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        streamId: "default",
        name: "alert-monitor",
        rubricId: "trace_metrics_v1",
        sampleRate: 1,
        enabled: true,
      }),
    });
    const { monitor } = (await monitorResponse.json()) as { monitor: { id: string } };

    const createResponse = await app.request("/traces", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "short",
      }),
    });
    const created = (await createResponse.json()) as { id: string };
    await app.request(`/traces/${created.id}/complete`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ output: "x" }),
    });

    await drainAllQueuedJobs();
    await waitForPendingAlertEvaluations();

    fetchMock.mockRestore();

    const historyResponse = await app.request(
      "/alerts/history?projectId=demo",
      { headers: headers() },
    );
    expect(historyResponse.status).toBe(200);
    const history = (await historyResponse.json()) as {
      history: Array<{ ruleId: string; webhookStatus?: string }>;
    };
    expect(history.history.length).toBeGreaterThan(0);
    expect(webhookCalls.length).toBeGreaterThan(0);

    void monitor;
  });

  it("fires a metric threshold webhook once inside the cooldown window", async () => {
    const webhookCalls: unknown[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "https://hooks.test/metric") {
        webhookCalls.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response("ok", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const projectId = "alerts-metric";
    const ruleResponse = await app.request("/alerts/rules", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId,
        streamId: "default",
        name: "slow-traces",
        severity: "warning",
        windowMinutes: 15,
        enabled: true,
        triggerType: "metric.threshold",
        webhookUrl: "https://hooks.test/metric",
        conditions: [
          {
            metric: "latency_ms",
            level: "trace",
            aggregation: "average",
            operator: "gte",
            threshold: 0,
          },
        ],
      }),
    });
    expect(ruleResponse.status).toBe(201);

    const first = await app.request("/traces", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId,
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "one",
      }),
    });
    const created = (await first.json()) as { id: string };
    await app.request(`/traces/${created.id}/complete`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ output: "x" }),
    });
    await waitForPendingAlertEvaluations();

    expect(webhookCalls.length).toBe(1);

    const second = await app.request("/traces", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId,
        agentVersion: "1.0.0",
        modelName: "gpt-5-mini",
        input: "two",
      }),
    });
    const createdTwo = (await second.json()) as { id: string };
    await app.request(`/traces/${createdTwo.id}/complete`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ output: "y" }),
    });
    await waitForPendingAlertEvaluations();

    expect(webhookCalls.length).toBe(1);

    const historyResponse = await app.request(
      `/alerts/history?projectId=${projectId}`,
      { headers: headers() },
    );
    const history = (await historyResponse.json()) as {
      history: Array<{ webhookStatus?: string }>;
    };
    expect(history.history).toHaveLength(1);
    expect(history.history[0]?.webhookStatus).toBe("sent");

    fetchMock.mockRestore();
  });

  it("rejects a private webhook URL", async () => {
    const response = await app.request("/alerts/rules", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "alerts-ssrf",
        streamId: "default",
        name: "bad-hook",
        severity: "warning",
        windowMinutes: 15,
        enabled: true,
        webhookUrl: "http://127.0.0.1/hook",
        conditions: [
          {
            metric: "latency_ms",
            level: "trace",
            aggregation: "average",
            operator: "gt",
            threshold: 1,
          },
        ],
      }),
    });
    expect(response.status).toBe(400);
  });

  it("delivers a test webhook without waiting for traffic", async () => {
    const webhookCalls: unknown[] = [];
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "https://hooks.test/test-hook") {
        webhookCalls.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response("ok", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const created = await app.request("/alerts/rules", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "alerts-test",
        streamId: "default",
        name: "test-hook",
        severity: "info",
        windowMinutes: 15,
        enabled: true,
        webhookUrl: "https://hooks.test/test-hook",
        conditions: [
          {
            metric: "latency_ms",
            level: "trace",
            aggregation: "average",
            operator: "gt",
            threshold: 1,
          },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const { rule } = (await created.json()) as { rule: { id: string } };

    const testResponse = await app.request(`/alerts/rules/${rule.id}/test`, {
      method: "POST",
      headers: headers(),
    });
    expect(testResponse.status).toBe(200);
    expect(webhookCalls.length).toBe(1);
    expect(webhookCalls[0]).toMatchObject({ text: 'Test alert "test-hook"' });

    fetchMock.mockRestore();
  });

  it("creates annotation queues and assigns traces", async () => {
    const createResponse = await app.request("/annotations/queues", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        projectId: "demo",
        name: "safety-review",
      }),
    });
    expect(createResponse.status).toBe(201);
    const { queue } = (await createResponse.json()) as { queue: { id: string } };

    const assignResponse = await app.request(`/annotations/queues/${queue.id}/assign`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ traceIds: ["trace-a", "trace-b"] }),
    });
    expect(assignResponse.status).toBe(200);
    const assigned = (await assignResponse.json()) as {
      queue: { items: Array<{ traceId: string; status: string }> };
    };
    expect(assigned.queue.items).toHaveLength(2);
    expect(assigned.queue.items.every((item) => item.status === "pending")).toBe(
      true,
    );

    const reviewResponse = await app.request(`/annotations/queues/${queue.id}/review`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ traceId: "trace-a", reviewedBy: "reviewer-1" }),
    });
    expect(reviewResponse.status).toBe(200);
    const reviewed = (await reviewResponse.json()) as {
      queue: { items: Array<{ traceId: string; status: string }> };
    };
    expect(
      reviewed.queue.items.find((item) => item.traceId === "trace-a")?.status,
    ).toBe("reviewed");
  });
});
