import { Hono } from "hono";
import type postgres from "postgres";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import { newInteractionId } from "../../domain/interaction";
import { saveLocalInteractionEvents } from "../persistence/json-file-interaction.store";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";

const interactionEventSchema = z
  .object({
    event_id: z.string().uuid().optional(),
    timestamp: z.string().datetime().optional(),

    tenant_id: z.string().optional().nullable(),
    app: z.string().min(1),
    env: z.string().min(1),

    agent_name: z.string().min(1),
    agent_version: z.string().min(1),

    model_name: z.string().min(1),
    model_version: z.string().optional().nullable(),

    task_type: z.string().min(1),
    session_id: z.string().optional().nullable(),
    turn_index: z.number().int().optional().nullable(),
  })
  .passthrough();

const ingestBodySchema = z.object({
  events: z.array(interactionEventSchema).min(1),
});

export function createInteractionIngestRoutes(sql: postgres.Sql | undefined) {
  const app = new Hono();

  if (!sql) {
    app.post(
      "/ingest-interactions",
      zValidator("json", ingestBodySchema),
      async (c) => {
        const body = c.req.valid("json");
        const stored = await saveLocalInteractionEvents(body.events);
        if (stored > 0) {
          await enqueueJob({
            name: JOB_NAMES.JUDGE_INTERACTION,
            payload: { mode: "batch" },
          });
        }
        return c.json({ stored, total: body.events.length, storage: "local-json" });
      },
    );
    return app;
  }

  app.post(
    "/ingest-interactions",
    zValidator("json", ingestBodySchema),
    async (c) => {
      const body = c.req.valid("json");

      let stored = 0;

      for (const event of body.events) {
        const id = event.event_id ?? newInteractionId();

        try {
          // eslint-disable-next-line no-await-in-loop
          await sql`
            INSERT INTO interactions (
              id,
              tenant_id,
              app,
              env,
              agent_name,
              agent_version,
              model_name,
              model_version,
              task_type,
              session_id,
              turn_index,
              payload
            ) VALUES (
              ${id},
              ${event.tenant_id ?? null},
              ${event.app},
              ${event.env},
              ${event.agent_name},
              ${event.agent_version},
              ${event.model_name},
              ${event.model_version ?? null},
              ${event.task_type},
              ${event.session_id ?? null},
              ${event.turn_index ?? null},
              ${JSON.stringify(event)}::jsonb
            )
            ON CONFLICT (id) DO NOTHING
          `;
          stored += 1;
        } catch {
          // For now, skip invalid rows and continue
          // In the future we can add DLQ / logging here.
        }
      }

      if (stored > 0) {
        await enqueueJob({
          name: JOB_NAMES.JUDGE_INTERACTION,
          payload: { mode: "batch" },
        });
      }

      return c.json({ stored, total: body.events.length });
    },
  );

  return app;
}
