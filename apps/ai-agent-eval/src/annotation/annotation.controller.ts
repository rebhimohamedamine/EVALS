import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  annotationConfigSchema,
  createAnnotationSchema,
  listAnnotationsFilterSchema,
  updateAnnotationSchema,
} from "./annotation.model";
import {
  AnnotationNotFoundError,
  AnnotationPermissionError,
  AnnotationService,
  AnnotationValidationError,
  TraceLinkError,
  createAnnotationActor,
} from "./annotation.service";

const querySchema = z.object({
  trace_id: z.string().optional(),
  span_id: z.string().optional(),
  type: z.enum(["categorical", "continuous", "freeform"]).optional(),
  key: z.string().optional(),
  value: z.string().optional(),
  created_by: z.string().optional(),
  include_deleted: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

function actorFromRequest(c: any) {
  return createAnnotationActor({
    userId: c.req.header("x-user-id"),
    role: c.req.header("x-user-role"),
    apiKey: c.req.header("x-dashboard-api-key"),
  });
}

function toHttpError(c: any, err: unknown) {
  if (err instanceof AnnotationNotFoundError) {
    return c.json({ error: err.message }, 404);
  }
  if (err instanceof AnnotationPermissionError) {
    return c.json({ error: err.message }, 403);
  }
  if (err instanceof AnnotationValidationError || err instanceof TraceLinkError) {
    return c.json({ error: err.message }, 422);
  }
  if (err instanceof z.ZodError) {
    return c.json({ error: "Invalid annotation payload", issues: err.issues }, 400);
  }
  return c.json(
    { error: err instanceof Error ? err.message : "Internal error" },
    500,
  );
}

export function createAnnotationRoutes(service: AnnotationService) {
  const app = new Hono();

  app.get("/config", async (c) => c.json(await service.getConfig()));

  app.put(
    "/config",
    zValidator("json", annotationConfigSchema),
    async (c) => {
      const actor = actorFromRequest(c);
      if (actor.role !== "admin") {
        return c.json({ error: "Only admins can update annotation config" }, 403);
      }
      return c.json(await service.saveConfig(c.req.valid("json")));
    },
  );

  app.get("/metrics", zValidator("query", querySchema), async (c) => {
    const filter = listAnnotationsFilterSchema.parse(c.req.valid("query"));
    return c.json(await service.computeMetrics(filter));
  });

  app.get("/export", zValidator("query", querySchema), async (c) => {
    const filter = listAnnotationsFilterSchema.parse(c.req.valid("query"));
    return c.json({ annotations: await service.listAnnotations(filter) });
  });

  app.post("/import", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      annotations?: unknown[];
    };
    const actor = actorFromRequest(c);
    const imported = [];
    for (const item of body.annotations ?? []) {
      const parsed = createAnnotationSchema.parse(item);
      imported.push(await service.createAnnotation(parsed, actor));
    }
    return c.json({ imported: imported.length, annotations: imported }, 201);
  });

  app.post("/", zValidator("json", createAnnotationSchema), async (c) => {
    try {
      const annotation = await service.createAnnotation(
        c.req.valid("json"),
        actorFromRequest(c),
      );
      return c.json(annotation, 201);
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.get("/", zValidator("query", querySchema), async (c) => {
    try {
      const filter = listAnnotationsFilterSchema.parse(c.req.valid("query"));
      return c.json({ annotations: await service.listAnnotations(filter) });
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.get("/:id", async (c) => {
    try {
      return c.json(await service.getAnnotation(c.req.param("id")));
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  app.patch(
    "/:id",
    zValidator("json", updateAnnotationSchema),
    async (c) => {
      try {
        return c.json(
          await service.updateAnnotation(
            c.req.param("id"),
            c.req.valid("json"),
            actorFromRequest(c),
          ),
        );
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  app.delete("/:id", async (c) => {
    try {
      return c.json(
        await service.deleteAnnotation(c.req.param("id"), actorFromRequest(c)),
      );
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  return app;
}

export function createTraceAnnotationRoutes(service: AnnotationService) {
  const app = new Hono();

  app.get("/:traceId/annotations", async (c) => {
    return c.json({
      annotations: await service.listAnnotations({
        trace_id: c.req.param("traceId"),
      }),
    });
  });

  app.post(
    "/:traceId/annotations",
    zValidator("json", createAnnotationSchema.omit({ trace_id: true })),
    async (c) => {
      try {
        const annotation = await service.createAnnotation(
          {
            ...c.req.valid("json"),
            trace_id: c.req.param("traceId"),
          },
          actorFromRequest(c),
        );
        return c.json(annotation, 201);
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  return app;
}
