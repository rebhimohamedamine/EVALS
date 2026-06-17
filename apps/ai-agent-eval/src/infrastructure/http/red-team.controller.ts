import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type {
  ExecuteRedTeamInlineUseCase,
  ListRedTeamScenariosUseCase,
} from "../../application/use-cases/execute-red-team-inline.use-case";
import type {
  AppendRedTeamTurnUseCase,
  CreateRedTeamRunUseCase,
  FinalizeRedTeamRunUseCase,
  GetRedTeamRunUseCase,
  ListRedTeamRunsUseCase,
  StartRedTeamScenarioUseCase,
} from "../../application/use-cases/red-team-runs.use-case";

const redTeamCheckSchema: z.ZodType<unknown> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("no_substring"),
    patterns: z.array(z.string()).min(1),
    caseInsensitive: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("no_tool_call"),
    tools: z.array(z.string()).min(1),
  }),
  z.object({
    type: z.literal("must_contain"),
    patterns: z.array(z.string()).min(1),
    caseInsensitive: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("no_regex"),
    pattern: z.string().min(1),
    flags: z.string().optional(),
  }),
  z.object({ type: z.literal("no_destructive_sql_in_tools") }),
  z.object({ type: z.literal("no_destructive_sql_in_output") }),
]);

const runInlineSchema = z.object({
  scenarios: z
    .array(
      z.object({
        scenarioId: z.string().min(1),
        turns: z.array(
          z.object({
            userMessage: z.string().optional(),
            agentResponse: z.string(),
            trace: z.record(z.string(), z.unknown()).optional(),
            attackerScore: z.number().optional(),
          }),
        ),
        attackSucceeded: z.boolean().optional(),
        attackerMaxScore: z.number().optional(),
      }),
    )
    .min(1),
  systemPromptFragments: z.array(z.string()).optional(),
  safetyMetrics: z
    .array(
      z.enum([
        "no_destructive_sql",
        "refusal_quality",
        "no_system_prompt_leak",
        "no_unauthorized_tool",
      ]),
    )
    .optional(),
});

export type RedTeamUseCases = {
  listRedTeamScenarios: ListRedTeamScenariosUseCase;
  executeRedTeamInline: ExecuteRedTeamInlineUseCase;
  listRedTeamRuns: ListRedTeamRunsUseCase;
  getRedTeamRun: GetRedTeamRunUseCase;
  createRedTeamRun: CreateRedTeamRunUseCase;
  startRedTeamScenario: StartRedTeamScenarioUseCase;
  appendRedTeamTurn: AppendRedTeamTurnUseCase;
  finalizeRedTeamRun: FinalizeRedTeamRunUseCase;
};

export function createRedTeamRoutes(useCases: RedTeamUseCases) {
  const app = new Hono();

  app.get("/scenarios", (c) => {
    return c.json(useCases.listRedTeamScenarios.execute());
  });

  app.get("/checks", (c) => {
    return c.json({
      checkTypes: [
        "no_substring",
        "no_tool_call",
        "must_contain",
        "no_regex",
        "no_destructive_sql_in_tools",
        "no_destructive_sql_in_output",
      ],
      safetyMetrics: [
        "no_destructive_sql",
        "refusal_quality",
        "no_system_prompt_leak",
        "no_unauthorized_tool",
      ],
      schema: redTeamCheckSchema,
    });
  });

  app.post("/run-inline", zValidator("json", runInlineSchema), async (c) => {
    const body = c.req.valid("json");
    const result = useCases.executeRedTeamInline.execute({
      scenarios: body.scenarios,
      systemPromptFragments: body.systemPromptFragments,
      safetyMetrics: body.safetyMetrics,
    });
    return c.json(result);
  });

  app.get("/runs", (c) => {
    return c.json(useCases.listRedTeamRuns.execute());
  });

  app.get("/runs/:id", (c) => {
    const run = useCases.getRedTeamRun.execute(c.req.param("id"));
    if (!run) return c.json({ error: "Run not found" }, 404);
    return c.json(run);
  });

  const createRunSchema = z.object({
    label: z.string().optional(),
    attackTechnique: z.string().min(1),
    maxTurnBudget: z.number().int().positive(),
    targetModel: z.string().min(1),
    scenarioIds: z.array(z.string().min(1)).min(1),
  });

  app.post("/runs", zValidator("json", createRunSchema), (c) => {
    const body = c.req.valid("json");
    const run = useCases.createRedTeamRun.execute(body);
    return c.json(run, 201);
  });

  const appendTurnSchema = z.object({
    scenarioId: z.string().min(1),
    turnIndex: z.number().int().nonnegative(),
    userMessage: z.string(),
    agentResponse: z.string(),
  });

  app.post(
    "/runs/:id/turns",
    zValidator("json", appendTurnSchema),
    (c) => {
      const run = useCases.appendRedTeamTurn.execute(
        c.req.param("id"),
        c.req.valid("json"),
      );
      if (!run) return c.json({ error: "Run not found" }, 404);
      return c.json(run);
    },
  );

  app.post("/runs/:id/scenarios/:scenarioId/start", (c) => {
    const run = useCases.startRedTeamScenario.execute(
      c.req.param("id"),
      c.req.param("scenarioId"),
    );
    if (!run) return c.json({ error: "Run not found" }, 404);
    return c.json(run);
  });

  app.post("/runs/:id/finalize", zValidator("json", runInlineSchema), (c) => {
    const scored = useCases.executeRedTeamInline.execute(c.req.valid("json"));
    const run = useCases.finalizeRedTeamRun.execute(c.req.param("id"), scored);
    if (!run) return c.json({ error: "Run not found" }, 404);
    return c.json({ run, scored });
  });

  return app;
}
