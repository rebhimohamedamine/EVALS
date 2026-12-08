import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { SimulationRunner } from "../../application/simulation/simulation-runner";
import type { AuthVariables } from "./auth.middleware";

const criterionSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
});

const targetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("url"), url: z.string().url() }),
  z.object({ kind: z.literal("connector"), connectorId: z.string().min(1) }),
]);

const policySchema = z.object({
  persona: z.string().min(1),
  goal: z.string().min(1),
  style: z.string().optional(),
  constraints: z.array(z.string().min(1)).optional(),
});

const stopConditionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("max_turns") }),
  z.object({ type: z.literal("user_done") }),
  z.object({
    type: z.literal("goal_satisfied"),
    minScore: z.number().min(0).max(1),
    confirmTurns: z.number().int().min(1).max(5).optional(),
  }),
  z.object({
    type: z.literal("judge_fail"),
    minTurnScore: z.number().min(0).max(1),
  }),
  z.object({ type: z.literal("agent_error") }),
]);

const runSimulationSchema = z.object({
  projectId: z.string().min(1),
  apiKey: z.string().min(1).optional(),
  scenarioDescription: z.string().min(1),
  criteria: z.array(criterionSchema).min(1),
  target: targetSchema,
  maxTurns: z.number().int().min(1).max(20).default(3),
  conversationId: z.string().optional(),
  policy: policySchema.optional(),
  stopConditions: z.array(stopConditionSchema).optional(),
  trajectoryMetrics: z
    .array(
      z.enum([
        "trajectory_quality",
        "goal_completion",
        "agentic_planning_quality",
        "answer_correctness",
        "final_answer_faithfulness",
      ]),
    )
    .optional(),
});

export function createSimulationRoutes(runner: SimulationRunner) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.post("/run", zValidator("json", runSimulationSchema), async (c) => {
    const input = c.req.valid("json");
    const apiKey =
      input.apiKey ?? (c as Context<{ Variables: AuthVariables }>).get("apiKey") ?? "";
    const result = await runner.run({
      projectId: input.projectId,
      apiKey,
      scenarioDescription: input.scenarioDescription,
      criteria: input.criteria,
      target: input.target,
      maxTurns: input.maxTurns,
      conversationId: input.conversationId,
      policy: input.policy,
      stopConditions: input.stopConditions,
      trajectoryMetrics: input.trajectoryMetrics,
    });
    return c.json({ simulation: result }, 201);
  });

  return app;
}
