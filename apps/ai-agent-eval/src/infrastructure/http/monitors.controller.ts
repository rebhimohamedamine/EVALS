import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { Monitor, MonitorId } from "../../domain/monitor";
import type { MonitorStore } from "../persistence/monitor.store";
import type { MonitorEvalResultStore } from "../persistence/monitor-eval-result.store";
import { EvaluateTraceMonitorUseCase } from "../../application/use-cases/evaluate-trace-monitor.use-case";
import type { AuthVariables } from "./auth.middleware";
import { requireProjectAccess } from "./project-auth";
import { getDashboardApiKey } from "../persistence/project-scope";

const createMonitorSchema = z.object({
  projectId: z.string().min(1),
  streamId: z.string().min(1).default("default"),
  name: z.string().min(1).max(120),
  rubricId: z.string().min(1).nullable().optional(),
  metricPackId: z.string().min(1).nullable().optional(),
  sampleRate: z.number().min(0).max(1).default(1),
  enabled: z.boolean().default(true),
});

const updateMonitorSchema = createMonitorSchema
  .omit({ projectId: true })
  .partial();

export function createMonitorRoutes(deps: {
  monitorStore: MonitorStore;
  monitorEvalResultStore: MonitorEvalResultStore;
  evaluateTraceMonitor: EvaluateTraceMonitorUseCase;
}) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/", async (c) => {
    const projectId = c.req.query("projectId");
    const streamId = c.req.query("streamId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    await requireProjectAccess(c, projectId);
    return c.json({
      monitors: await deps.monitorStore.list(projectId, streamId),
    });
  });

  app.get("/:id/results", async (c) => {
    const monitor = await deps.monitorStore.findById(c.req.param("id"));
    if (!monitor) return c.json({ error: "Monitor not found." }, 404);
    await requireProjectAccess(c, monitor.projectId);
    const limit = Number(c.req.query("limit") ?? "100");
    return c.json({
      results: await deps.monitorEvalResultStore.list({
        monitorId: monitor.id,
        limit: Number.isFinite(limit) ? limit : 100,
      }),
    });
  });

  app.get("/:id", async (c) => {
    const monitor = await deps.monitorStore.findById(c.req.param("id"));
    if (!monitor) return c.json({ error: "Monitor not found." }, 404);
    await requireProjectAccess(c, monitor.projectId);
    return c.json({ monitor });
  });

  app.post("/", zValidator("json", createMonitorSchema), async (c) => {
    const input = c.req.valid("json");
    await requireProjectAccess(c, input.projectId);
    const now = new Date().toISOString();
    const monitor: Monitor = {
      id: crypto.randomUUID() as MonitorId,
      projectId: input.projectId,
      streamId: input.streamId,
      name: input.name,
      rubricId: input.rubricId ?? null,
      metricPackId: input.metricPackId ?? null,
      sampleRate: input.sampleRate,
      enabled: input.enabled,
      createdAt: now,
      updatedAt: now,
    };
    return c.json({ monitor: await deps.monitorStore.create(monitor) }, 201);
  });

  app.patch("/:id", zValidator("json", updateMonitorSchema), async (c) => {
    const existing = await deps.monitorStore.findById(c.req.param("id"));
    if (!existing) return c.json({ error: "Monitor not found." }, 404);
    await requireProjectAccess(c, existing.projectId);
    const monitor = await deps.monitorStore.update(existing.id, c.req.valid("json"));
    if (!monitor) return c.json({ error: "Monitor not found." }, 404);
    return c.json({ monitor });
  });

  app.delete("/:id", async (c) => {
    const existing = await deps.monitorStore.findById(c.req.param("id"));
    if (!existing) return c.json({ error: "Monitor not found." }, 404);
    await requireProjectAccess(c, existing.projectId);
    const deleted = await deps.monitorStore.delete(existing.id);
    if (!deleted) return c.json({ error: "Monitor not found." }, 404);
    return c.json({ deleted: true });
  });

  app.post("/:id/evaluate", async (c) => {
    const monitor = await deps.monitorStore.findById(c.req.param("id"));
    if (!monitor) return c.json({ error: "Monitor not found." }, 404);
    await requireProjectAccess(c, monitor.projectId);
    const body = await c.req.json<{ traceId?: string; apiKey?: string }>();
    if (!body.traceId) return c.json({ error: "traceId is required." }, 400);
    const apiKey = body.apiKey ?? getDashboardApiKey() ?? "";
    const result = await deps.evaluateTraceMonitor.execute(
      {
        monitorId: monitor.id,
        traceId: body.traceId as never,
        apiKey,
      },
      monitor,
    );
    return c.json({ result }, 201);
  });

  return app;
}
