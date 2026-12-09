import { Hono, type Context } from "hono";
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
  type AnnotationActor,
} from "./annotation.service";
import type { AuthService } from "../application/auth.service";
import type { AuthVariables } from "../infrastructure/http/auth.middleware";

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

// Derives the actor from the caller's *authenticated* identity (the API key
// bearerAuthMiddleware already validated), never from client-supplied
// headers — x-user-id/x-user-role used to let any caller holding a valid key
// self-declare "admin" and impersonate any userId. isSiteAdmin (which today
// covers DASHBOARD_API_KEY/ADMIN_API_KEY and any DB-backed unrestricted key)
// maps to the "admin" annotation role; everything else is "annotator", same
// default createAnnotationActor already used for a missing/invalid role.
async function actorFromRequest(
  c: Context<{ Variables: AuthVariables }>,
  authService: AuthService,
): Promise<AnnotationActor> {
  const apiKey = c.get("apiKey") as string | undefined;
  // /annotations/* now runs behind sessionOrIdentityMiddleware, which
  // already resolved and set identity — reuse it instead of a second
  // resolveIdentity DB round-trip. The JIT resolve stays as a fallback for
  // any caller that reaches this without going through that middleware.
  const identity = c.get("identity") ?? (apiKey ? await authService.resolveIdentity({ apiKey }) : null);
  return createAnnotationActor({
    userId: identity?.userId ?? undefined,
    role: identity?.isSiteAdmin ? "admin" : undefined,
    apiKey,
  });
}

function toHttpError(c: Context<{ Variables: AuthVariables }>, err: unknown) {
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

export function createAnnotationRoutes(service: AnnotationService, authService: AuthService) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/config", async (c) => c.json(await service.getConfig()));

  app.put(
    "/config",
    zValidator("json", annotationConfigSchema),
    async (c) => {
      const actor = await actorFromRequest(c, authService);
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
    const actor = await actorFromRequest(c, authService);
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
        await actorFromRequest(c, authService),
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
            await actorFromRequest(c, authService),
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
        await service.deleteAnnotation(c.req.param("id"), await actorFromRequest(c, authService)),
      );
    } catch (err) {
      return toHttpError(c, err);
    }
  });

  return app;
}

export function createTraceAnnotationRoutes(service: AnnotationService, authService: AuthService) {
  const app = new Hono<{ Variables: AuthVariables }>();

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
          await actorFromRequest(c, authService),
        );
        return c.json(annotation, 201);
      } catch (err) {
        return toHttpError(c, err);
      }
    },
  );

  return app;
}
