import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { SimulationRunner } from "../../application/simulation/simulation-runner";

const criterionSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
});

const targetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: z.string().url() }),
  z.object({ kind: z.literal("connector"), connectorId: z.string().min(1) }),
]);

const runSimulationSchema = z.object({
  projectId: z.string().min(1),
  apiKey: z.string().min(1).optional(),
  scenarioDescription: z.string().min(1),
  criteria: z.array(criterionSchema).min(1),
  target: targetSchema,
  maxTurns: z.number().int().min(1).max(20).default(3),
  conversationId: z.string().optional(),
});

export function createSimulationRoutes(runner: SimulationRunner) {
  const app = new Hono();

  app.post("/run", zValidator("json", runSimulationSchema), async (c) => {
    const input = c.req.valid("json");
    const apiKey = input.apiKey ?? process.env["DASHBOARD_API_KEY"] ?? "local-dev";
    const result = await runner.run({
      projectId: input.projectId,
      apiKey,
      scenarioDescription: input.scenarioDescription,
      criteria: input.criteria,
      target: input.target,
      maxTurns: input.maxTurns,
      conversationId: input.conversationId,
    });
    return c.json({ simulation: result }, 201);
  });

  return app;
}
