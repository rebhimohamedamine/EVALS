import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  AnnotationQueueNotFoundError,
  AnnotationQueueService,
} from "./annotation-queue.service";
import {
  assignTracesSchema,
  createAnnotationQueueSchema,
  reviewQueueItemSchema,
} from "./annotation-queue.model";
import type { AuthVariables } from "../infrastructure/http/auth.middleware";
import { requireProjectAccess } from "../infrastructure/http/project-auth";

export function createAnnotationQueueRoutes(service: AnnotationQueueService) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    await requireProjectAccess(c, projectId);
    return c.json({ queues: await service.listQueues(projectId) });
  });

  app.post("/", zValidator("json", createAnnotationQueueSchema), async (c) => {
    const input = c.req.valid("json");
    await requireProjectAccess(c, input.projectId);
    const queue = await service.createQueue(input);
    return c.json({ queue }, 201);
  });

  app.get("/:id", async (c) => {
    try {
      const queue = await service.getQueue(c.req.param("id"));
      await requireProjectAccess(c, queue.projectId);
      return c.json({ queue });
    } catch (error) {
      if (error instanceof AnnotationQueueNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
  });

  app.post(
    "/:id/assign",
    zValidator("json", assignTracesSchema),
    async (c) => {
      try {
        const existing = await service.getQueue(c.req.param("id"));
        await requireProjectAccess(c, existing.projectId);
        const queue = await service.assignTraces(
          c.req.param("id"),
          c.req.valid("json"),
        );
        return c.json({ queue });
      } catch (error) {
        if (error instanceof AnnotationQueueNotFoundError) {
          return c.json({ error: error.message }, 404);
        }
        throw error;
      }
    },
  );

  app.post(
    "/:id/review",
    zValidator("json", reviewQueueItemSchema),
    async (c) => {
      try {
        const existing = await service.getQueue(c.req.param("id"));
        await requireProjectAccess(c, existing.projectId);
        const queue = await service.reviewTrace(
          c.req.param("id"),
          c.req.valid("json"),
        );
        return c.json({ queue });
      } catch (error) {
        if (error instanceof AnnotationQueueNotFoundError) {
          return c.json({ error: error.message }, 404);
        }
        throw error;
      }
    },
  );

  app.delete("/:id", async (c) => {
    try {
      const existing = await service.getQueue(c.req.param("id"));
      await requireProjectAccess(c, existing.projectId);
    } catch (error) {
      if (error instanceof AnnotationQueueNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      throw error;
    }
    const deleted = await service.deleteQueue(c.req.param("id"));
    if (!deleted) return c.json({ error: "Queue not found." }, 404);
    return c.json({ deleted: true });
  });

  return app;
}
