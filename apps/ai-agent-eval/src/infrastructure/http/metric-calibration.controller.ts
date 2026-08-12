import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { MetricCalibrationService } from "../../application/metric-calibration.service";
import type { AuthVariables } from "./auth.middleware";
import { requireProjectAccess } from "./project-auth";

const projectQuerySchema = z.object({
  projectId: z.string().min(1),
});

const metricNameParamsSchema = z.object({
  metricName: z.string().min(1),
});

export function createMetricCalibrationRoutes(service: MetricCalibrationService) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/dashboard", zValidator("query", projectQuerySchema), async (c) => {
    const { projectId } = c.req.valid("query");
    await requireProjectAccess(c, projectId);
    return c.json(await service.dashboard(projectId));
  });

  app.get(
    "/:metricName",
    zValidator("param", metricNameParamsSchema),
    zValidator("query", projectQuerySchema),
    async (c) => {
      const { metricName } = c.req.valid("param");
      const { projectId } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const detail = await service.detail(projectId, metricName);
      if (!detail) {
        return c.json({ error: `Metric "${metricName}" is not LLM-judge calibratable.` }, 404);
      }
      return c.json({ calibration: detail });
    },
  );

  return app;
}
