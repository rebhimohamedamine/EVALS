import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AskEviUseCase } from "../../application/use-cases/ask-evi.use-case";
import type { AuthService } from "../../application/auth.service";
import type { AuthenticatedIdentity } from "../../domain/user";
import type { AuthVariables } from "./auth.middleware";
import {
  ProjectAccessDeniedError,
  requireProjectAccess,
} from "./project-auth";

const entityRefSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("trace"), id: z.string().min(1) }),
  z.object({
    type: z.literal("span"),
    id: z.string().min(1),
    trace_id: z.string().min(1),
  }),
  z.object({ type: z.literal("session"), id: z.string().min(1) }),
  z.object({ type: z.literal("eval_run"), id: z.string().min(1) }),
  z.object({
    type: z.literal("eval_result"),
    id: z.string().min(1),
    run_id: z.string().min(1),
  }),
  z.object({
    type: z.literal("dataset"),
    id: z.string().min(1),
    kind: z.string().min(1),
  }),
  z.object({ type: z.literal("experiment"), id: z.string().min(1) }),
  z.object({ type: z.literal("diagnostic_issue"), id: z.string().min(1) }),
]);

const uiContextSchema = z.object({
  schema_version: z.literal("1.0"),
  captured_at: z.string().min(1),
  route: z.enum([
    "observability.logs",
    "observability.trends",
    "trace.detail",
    "span.detail",
    "session.detail",
    "test_run.detail",
    "test_run.compare",
    "dataset.detail",
    "experiment.detail",
    "diagnostics.list",
    "diagnostics.issue",
    "metrics.detail",
    "unknown",
  ]),
  org_id: z.string().optional(),
  project_id: z.string().min(1),
  focus: entityRefSchema.optional(),
  workspace: z
    .object({
      tab: z.string().optional(),
      panel: z.string().optional(),
    })
    .optional(),
  stream_id: z.string().optional(),
  conversation_id: z.string().optional(),
  time_range: z
    .object({
      from: z.string(),
      to: z.string(),
    })
    .optional(),
  filters: z.record(z.string(), z.unknown()).optional(),
  sort: z
    .object({
      field: z.string(),
      direction: z.enum(["asc", "desc"]),
    })
    .optional(),
  search_query: z.string().optional(),
  selection: z.array(entityRefSchema).optional(),
  visible_summary: z
    .object({
      trace_count: z.number().optional(),
      error_rate: z.number().optional(),
      avg_latency_ms: z.number().optional(),
      metric_averages: z.record(z.string(), z.number()).optional(),
    })
    .optional(),
  evaluation_context: z
    .object({
      run_id: z.string().optional(),
      experiment_id: z.string().optional(),
      dataset_id: z.string().optional(),
      dataset_kind: z
        .enum(["single_turn", "multi_turn", "benchmark"])
        .optional(),
      metric_names: z.array(z.string()).optional(),
      comparison: z
        .object({
          run_id_a: z.string(),
          run_id_b: z.string(),
        })
        .optional(),
    })
    .optional(),
  diagnostic_context: z
    .object({
      issue_id: z.string().optional(),
      scan_id: z.string().optional(),
    })
    .optional(),
  rendered_hints: z
    .object({
      page_title: z.string().optional(),
      primary_label: z.string().optional(),
      error_preview: z.string().optional(),
      selected_metric_value: z.number().optional(),
    })
    .optional(),
});

const chatBodySchema = z.object({
  projectId: z.string().min(1),
  message: z.string().min(1).max(4000),
  conversationId: z.string().optional(),
  uiContext: uiContextSchema,
});

export type EviRouteDeps = {
  askEvi: AskEviUseCase;
  authService: AuthService;
};

export function createEviRoutes(deps: EviRouteDeps): Hono<{
  Variables: AuthVariables;
}> {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.post("/chat", zValidator("json", chatBodySchema), async (c) => {
    const body = c.req.valid("json");
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) {
      return c.json({ error: "Authentication required" }, 401);
    }

    if (body.uiContext.project_id !== body.projectId) {
      return c.json(
        { error: "uiContext.project_id must match projectId" },
        400,
      );
    }

    try {
      await requireProjectAccess(c, body.projectId);
      await deps.authService.requireProjectRole(
        identity,
        body.projectId,
        "viewer",
      );
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }

    const command = {
      projectId: body.projectId,
      message: body.message,
      conversationId: body.conversationId,
      uiContext: body.uiContext,
      apiKey: c.get("apiKey") ?? "",
    };

    if (c.req.query("stream") !== "1") {
      try {
        const response = await deps.askEvi.execute(command);
        return c.json(response);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Evi request failed";
        return c.json({ error: message }, 500);
      }
    }

    // Streaming mode: NDJSON of `{type:"delta"}` chunks as Evi's final
    // answer is generated, followed by one `{type:"result"}` carrying the
    // full response (steps, diagnosis, nav links) once it's known.
    const encoder = new globalThis.TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        const closeStream = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {
            // The client may have already closed the connection.
          }
        };
        const emit = (event: Record<string, unknown>) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            closed = true;
          }
        };

        void (async () => {
          try {
            const response = await deps.askEvi.execute({
              ...command,
              onDelta: (text) => emit({ type: "delta", text }),
            });
            emit({ type: "result", response });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Evi request failed";
            emit({ type: "error", error: message });
          } finally {
            closeStream();
          }
        })();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  });

  app.get("/health", (c) => c.json({ status: "ok", service: "evi" }));

  return app;
}
