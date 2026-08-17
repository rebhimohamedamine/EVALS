import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { DashboardRecord, DashboardRecordId } from "../../domain/dashboard-record";
import type { DashboardRecordStore } from "../persistence/dashboard-record.store";
import type { AuthVariables } from "./auth.middleware";
import { listAccessibleProjectIdsForRequest, requireProjectAccess } from "./project-auth";

const widgetLayoutSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  w: z.number().int().min(1).max(12),
  h: z.number().int().min(1).max(36),
});

const widgetSchema = z.object({
  id: z.string().min(1),
  type: z.enum(["chart", "number", "table", "section"]),
  title: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  metricId: z.string().min(1).optional(),
  metricName: z.string().min(1).optional(),
  projectIds: z.array(z.string().min(1)).default([]),
  analysisMode: z.enum(["compare", "combine"]).default("compare"),
  chartType: z.enum(["line", "bar", "area"]).optional(),
  aggregation: z.enum(["count", "average", "sum", "minimum", "maximum"]).optional(),
  layout: widgetLayoutSchema.default({ x: 0, y: 0, w: 6, h: 6 }),
});

const createDashboardRecordSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1).max(120),
  owner: z.string().min(1).max(120).default("Workspace"),
  widgets: z.array(widgetSchema).default([]),
});

const updateDashboardRecordSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  widgets: z.array(widgetSchema).optional(),
});

export function createDashboardRecordRoutes(deps: { dashboardRecordStore: DashboardRecordStore }) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/", async (c) => {
    const projectId = c.req.query("projectId");
    if (projectId) {
      await requireProjectAccess(c, projectId);
      return c.json({
        dashboards: await deps.dashboardRecordStore.list(projectId),
      });
    }

    const accessibleProjectIds = await listAccessibleProjectIdsForRequest(c);
    const dashboards =
      accessibleProjectIds === null
        ? await deps.dashboardRecordStore.listAll()
        : await deps.dashboardRecordStore.listByProjectIds(accessibleProjectIds);
    return c.json({ dashboards });
  });

  app.get("/:id", async (c) => {
    const dashboard = await deps.dashboardRecordStore.findById(c.req.param("id"));
    if (!dashboard) return c.json({ error: "Dashboard not found." }, 404);
    await requireProjectAccess(c, dashboard.projectId);
    return c.json({ dashboard });
  });

  app.post("/", zValidator("json", createDashboardRecordSchema), async (c) => {
    const input = c.req.valid("json");
    await requireProjectAccess(c, input.projectId);
    const now = new Date().toISOString();
    const dashboard: DashboardRecord = {
      id: crypto.randomUUID() as DashboardRecordId,
      projectId: input.projectId,
      name: input.name,
      owner: input.owner,
      widgets: input.widgets,
      createdAt: now,
      updatedAt: now,
    };
    return c.json({ dashboard: await deps.dashboardRecordStore.create(dashboard) }, 201);
  });

  app.patch("/:id", zValidator("json", updateDashboardRecordSchema), async (c) => {
    const existing = await deps.dashboardRecordStore.findById(c.req.param("id"));
    if (!existing) return c.json({ error: "Dashboard not found." }, 404);
    await requireProjectAccess(c, existing.projectId);

    const input = c.req.valid("json");
    const dashboard = await deps.dashboardRecordStore.update(existing.id, input);
    if (!dashboard) return c.json({ error: "Dashboard not found." }, 404);
    return c.json({ dashboard });
  });

  return app;
}
