import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { MetricFeedbackService } from "../../application/metric-feedback.service";
import {
  createMetricFeedbackSchema,
  listMetricFeedbackFilterSchema,
} from "../../domain/metric-feedback";
import type { AuthVariables } from "./auth.middleware";
import { requireProjectAccess } from "./project-auth";

const summaryQuerySchema = z.object({
  projectId: z.string().min(1),
  metricName: z.string().min(1),
});

function reviewerFromRequest(c: {
  req: { header: (name: string) => string | undefined };
}): string {
  return c.req.header("x-user-id")?.trim() || "anonymous-reviewer";
}

export function createMetricFeedbackRoutes(service: MetricFeedbackService) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.post(
    "/",
    zValidator("json", createMetricFeedbackSchema),
    async (c) => {
      const body = c.req.valid("json");
      await requireProjectAccess(c, body.projectId);
      const feedback = await service.submit({
        ...body,
        reviewerId: reviewerFromRequest(c),
      });
      return c.json({ feedback }, 201);
    },
  );

  app.get("/", zValidator("query", listMetricFeedbackFilterSchema), async (c) => {
    const filter = c.req.valid("query");
    if (!filter.projectId) return c.json({ error: "projectId is required." }, 400);
    await requireProjectAccess(c, filter.projectId);
    const feedback = await service.list(filter);
    return c.json({ feedback });
  });

  app.get("/summary", zValidator("query", summaryQuerySchema), async (c) => {
    const { projectId, metricName } = c.req.valid("query");
    await requireProjectAccess(c, projectId);
    const summary = await service.summary(projectId, metricName);
    return c.json({ summary });
  });

  return app;
}
