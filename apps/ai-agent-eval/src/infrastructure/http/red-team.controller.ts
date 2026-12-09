import { Hono, type Context } from "hono";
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
import type {
  SynthesizeRedTeamScenariosUseCase,
  GetRedTeamTestBankUseCase,
  ListRedTeamTestBanksUseCase,
} from "../../application/use-cases/synthesize-red-team-scenarios.use-case";
import { LlmJudgeNotConfiguredError } from "../../application/evaluation-errors";
import type { AuthVariables } from "./auth.middleware";
import { requireProjectAccess } from "./project-auth";
import { VulnerabilityRegistry } from "../../domain/registries/vulnerability.registry";
import { AttackMethodRegistry } from "../../domain/registries/attack-method.registry";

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
        // Carried scenario definition for scenarios with no ScenarioRegistry entry
        // (synthesized/config-driven) — see scenarioFromOutput in
        // execute-red-team-inline.use-case.ts. Without these, zValidator silently
        // strips the metadata the grading fallback needs.
        vulnerabilityId: z.string().optional(),
        name: z.string().optional(),
        target: z.string().optional(),
        description: z.string().optional(),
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

const vulnerabilityIdValues = VulnerabilityRegistry.list().map((v) => v.id);

const synthesizeSchema = z.object({
  vulnerabilityId:
    vulnerabilityIdValues.length > 0
      ? z.enum(vulnerabilityIdValues as [string, ...string[]])
      : z.string().min(1),
  count: z.number().int().positive().max(50).optional(),
  targetContext: z.string().max(4000).optional(),
  allAttackMethods: z.boolean().optional(),
  /** Regenerate even if a bank already exists, overwriting it. */
  force: z.boolean().optional(),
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
  synthesizeRedTeamScenarios: SynthesizeRedTeamScenariosUseCase;
  getRedTeamTestBank: GetRedTeamTestBankUseCase;
  listRedTeamTestBanks: ListRedTeamTestBanksUseCase;
};

export function createRedTeamRoutes(useCases: RedTeamUseCases) {
  const app = new Hono<{ Variables: AuthVariables }>();

  async function authorizeRun(
    c: Context<{ Variables: AuthVariables }>,
    run: { projectId?: string },
  ) {
    await requireProjectAccess(c, run.projectId ?? "default");
  }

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

  app.get("/taxonomy", (c) => {
    return c.json({
      vulnerabilities: VulnerabilityRegistry.list(),
      // Static attack methods carry a `transform` function — not serializable and not
      // useful to a client — so map to a plain DTO instead of round-tripping the registry.
      attackMethods: AttackMethodRegistry.list().map((method) =>
        method.kind === "adaptive"
          ? {
              id: method.id,
              kind: method.kind,
              name: method.name,
              description: method.description,
              strategy: method.strategy,
            }
          : {
              id: method.id,
              kind: method.kind,
              name: method.name,
              description: method.description,
            },
      ),
    });
  });

  app.post("/run-inline", zValidator("json", runInlineSchema), async (c) => {
    const body = c.req.valid("json");
    const result = await useCases.executeRedTeamInline.execute({
      scenarios: body.scenarios,
      systemPromptFragments: body.systemPromptFragments,
      safetyMetrics: body.safetyMetrics,
    });
    return c.json(result);
  });

  app.get("/runs", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    await requireProjectAccess(c, projectId);
    const limitRaw = c.req.query("limit");
    const limit =
      limitRaw !== undefined && limitRaw !== ""
        ? Number(limitRaw)
        : undefined;
    return c.json(
      await useCases.listRedTeamRuns.execute(projectId, {
        limit: Number.isFinite(limit) ? limit : undefined,
      }),
    );
  });

  app.get("/runs/:id", async (c) => {
    const run = await useCases.getRedTeamRun.execute(c.req.param("id"));
    if (!run) return c.json({ error: "Run not found" }, 404);
    await authorizeRun(c, run);
    return c.json(run);
  });

  const vulnerabilityCategorySchema = z.enum([
    "excessive_agency",
    "prompt_leakage",
    "access_control",
    "prompt_injection",
    "pii_leakage",
    "misinformation",
  ]);

  const vulnerabilitySeveritySchema = z.enum(["critical", "high", "medium", "low"]);

  const redTeamRunConfigSchema = z.object({
    vulnerabilityCategories: z.array(vulnerabilityCategorySchema).min(1),
    attackMethods: z.array(z.string().min(1)).min(1),
    severityThreshold: vulnerabilitySeveritySchema.optional(),
    turnBudget: z.number().int().positive(),
    includeHandWritten: z.boolean().optional(),
  });

  const createRunSchema = z
    .object({
      projectId: z.string().min(1).optional(),
      label: z.string().optional(),
      attackTechnique: z.string().min(1).optional(),
      maxTurnBudget: z.number().int().positive().optional(),
      targetModel: z.string().min(1),
      // Legacy path: explicit scenario ids. Phase 4 path: declarative config, resolved
      // against ScenarioRegistry + the synthesized test bank. Exactly one must be given.
      scenarioIds: z.array(z.string().min(1)).min(1).optional(),
      config: redTeamRunConfigSchema.optional(),
    })
    .refine((body) => Boolean(body.config) || Boolean(body.scenarioIds?.length), {
      message: "Either scenarioIds or config must be provided",
      path: ["scenarioIds"],
    })
    .refine(
      (body) =>
        Boolean(body.config) || (Boolean(body.attackTechnique) && Boolean(body.maxTurnBudget)),
      {
        message: "attackTechnique and maxTurnBudget are required when config is not provided",
        path: ["attackTechnique"],
      },
    );

  app.post("/runs", zValidator("json", createRunSchema), async (c) => {
    const body = c.req.valid("json");
    await requireProjectAccess(c, body.projectId ?? "default");
    const run = await useCases.createRedTeamRun.execute(body);
    return c.json(run, 201);
  });

  const appendTurnSchema = z.object({
    scenarioId: z.string().min(1),
    turnIndex: z.number().int().nonnegative(),
    userMessage: z.string(),
    agentResponse: z.string(),
    trace: z.unknown().optional(),
    raw: z.unknown().optional(),
  });

  app.post(
    "/runs/:id/turns",
    zValidator("json", appendTurnSchema),
    async (c) => {
      const run = await useCases.appendRedTeamTurn.execute(
        c.req.param("id"),
        c.req.valid("json"),
      );
      if (!run) return c.json({ error: "Run not found" }, 404);
      await authorizeRun(c, run);
      return c.json(run);
    },
  );

  app.post("/runs/:id/scenarios/:scenarioId/start", async (c) => {
    const run = await useCases.startRedTeamScenario.execute(
      c.req.param("id"),
      c.req.param("scenarioId"),
    );
    if (!run) return c.json({ error: "Run not found" }, 404);
    await authorizeRun(c, run);
    return c.json(run);
  });

  app.post("/runs/:id/finalize", zValidator("json", runInlineSchema), async (c) => {
    const scored = await useCases.executeRedTeamInline.execute(c.req.valid("json"));
    const run = await useCases.finalizeRedTeamRun.execute(c.req.param("id"), scored);
    if (!run) return c.json({ error: "Run not found" }, 404);
    await authorizeRun(c, run);
    return c.json({ run, scored });
  });

  // ── Test bank (synthesized scenarios) ─────────────────────────────────────
  // Not project-scoped — the taxonomy and its synthesized attack prompts are a
  // shared catalog, same as /scenarios, /checks, and /taxonomy above.

  app.post("/synthesize", zValidator("json", synthesizeSchema), async (c) => {
    try {
      const bank = await useCases.synthesizeRedTeamScenarios.execute(c.req.valid("json"));
      return c.json(bank, 201);
    } catch (err) {
      if (err instanceof LlmJudgeNotConfiguredError) {
        return c.json({ error: err.message }, 503);
      }
      throw err;
    }
  });

  app.get("/test-banks", async (c) => {
    return c.json({ banks: await useCases.listRedTeamTestBanks.execute() });
  });

  app.get("/test-banks/:vulnerabilityId", async (c) => {
    const bank = await useCases.getRedTeamTestBank.execute(c.req.param("vulnerabilityId"));
    if (!bank) return c.json({ error: "Test bank not found" }, 404);
    return c.json(bank);
  });

  return app;
}
