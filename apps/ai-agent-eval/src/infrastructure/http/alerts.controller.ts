import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type {
  AlertMetricLevel,
  AlertMetricOption,
  AlertRule,
} from "../../domain/alert-rule";
import { AlertRuleStore } from "../persistence/alert-rule.store";
import type { AlertHistoryStore } from "../persistence/alert-history.store";
import type {
  ObservabilityMetricPayload,
  ObservabilityMetricStore,
} from "../persistence/observability-metric.store";
import type { AuthVariables } from "./auth.middleware";
import { requireProjectAccess } from "./project-auth";

const levelSchema = z.enum(["span", "trace", "session"]);
const aggregationSchema = z.enum([
  "average",
  "minimum",
  "maximum",
  "sum",
  "count",
]);
const operatorSchema = z.enum(["gt", "gte", "lt", "lte", "eq"]);

const conditionSchema = z.object({
  id: z.string().min(1).optional(),
  metric: z.string().min(1),
  level: levelSchema,
  aggregation: aggregationSchema,
  operator: operatorSchema,
  threshold: z.number().finite(),
});

const createRuleSchema = z.object({
  projectId: z.string().min(1),
  streamId: z.string().min(1),
  name: z.string().min(1).max(120),
  severity: z.enum(["info", "warning", "critical"]).default("warning"),
  windowMinutes: z.number().int().min(1).max(43_200),
  enabled: z.boolean().default(true),
  triggerType: z
    .enum([
      "metric.threshold",
      "eval.score.below",
      "error.rate.above",
      "red_team.fail",
    ])
    .default("metric.threshold"),
  webhookUrl: z.string().url().optional(),
  scoreThreshold: z.number().finite().optional(),
  conditions: z.array(conditionSchema).min(1),
});

const updateRuleSchema = createRuleSchema
  .omit({ projectId: true, streamId: true })
  .partial();

const CORE_METRICS: AlertMetricOption[] = [
  {
    id: "latency_ms",
    name: "Latency",
    level: "trace",
    unit: "ms",
    kind: "measurement",
    source: "telemetry",
  },
  {
    id: "total_tokens",
    name: "Total tokens",
    level: "trace",
    unit: "count",
    kind: "measurement",
    source: "telemetry",
  },
  {
    id: "error_rate",
    name: "Error rate",
    level: "trace",
    unit: "ratio",
    kind: "measurement",
    source: "telemetry",
  },
  {
    id: "success_rate",
    name: "Success rate",
    level: "trace",
    unit: "ratio",
    kind: "measurement",
    source: "telemetry",
  },
];

function titleCase(value: string) {
  return value
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function metricOption(
  metric: ObservabilityMetricPayload,
  level: AlertMetricLevel,
): AlertMetricOption {
  return {
    id: metric.metric,
    name: titleCase(metric.metric),
    level,
    unit: metric.unit ?? null,
    kind: metric.kind ?? null,
    source: "project",
  };
}

export function createAlertRoutes(
  metricStore: ObservabilityMetricStore,
  ruleStore: AlertRuleStore,
  historyStore?: AlertHistoryStore,
) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/metrics", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) {
      return c.json({ error: "projectId is required." }, 400);
    }
    await requireProjectAccess(c, projectId);

    const levels: AlertMetricLevel[] = ["span", "trace", "session"];
    const saved = await Promise.all(
      levels.map(async (level) => ({
        level,
        rows: await metricStore.listResults(projectId, level),
      })),
    );
    const byKey = new Map<string, AlertMetricOption>(
      CORE_METRICS.map((metric) => [`${metric.level}:${metric.id}`, metric]),
    );

    for (const group of saved) {
      for (const row of group.rows) {
        for (const metric of row.metrics) {
          const option = metricOption(metric, group.level);
          byKey.set(`${option.level}:${option.id}`, option);
        }
      }
    }

    return c.json({
      metrics: Array.from(byKey.values()).sort(
        (left, right) =>
          left.level.localeCompare(right.level) ||
          left.name.localeCompare(right.name),
      ),
    });
  });

  app.get("/rules", async (c) => {
    const projectId = c.req.query("projectId");
    const streamId = c.req.query("streamId");
    if (!projectId) {
      return c.json({ error: "projectId is required." }, 400);
    }
    await requireProjectAccess(c, projectId);
    return c.json({ rules: await ruleStore.list(projectId, streamId) });
  });

  app.post(
    "/rules",
    zValidator("json", createRuleSchema),
    async (c) => {
      const input = c.req.valid("json");
      await requireProjectAccess(c, input.projectId);
      const now = new Date().toISOString();
      const rule: AlertRule = {
        ...input,
        id: crypto.randomUUID(),
        conditions: input.conditions.map((condition) => ({
          ...condition,
          id: condition.id ?? crypto.randomUUID(),
        })),
        createdAt: now,
        updatedAt: now,
      };
      return c.json({ rule: await ruleStore.create(rule) }, 201);
    },
  );

  app.patch(
    "/rules/:id",
    zValidator("json", updateRuleSchema),
    async (c) => {
      const input = c.req.valid("json");
      const existing = await ruleStore.findById(c.req.param("id"));
      if (!existing) return c.json({ error: "Alert rule not found." }, 404);
      await requireProjectAccess(c, existing.projectId);
      const rule = await ruleStore.update(existing.id, {
        ...input,
        conditions: input.conditions?.map((condition) => ({
          ...condition,
          id: condition.id ?? crypto.randomUUID(),
        })),
      });
      return c.json({ rule });
    },
  );

  app.delete("/rules/:id", async (c) => {
    const existing = await ruleStore.findById(c.req.param("id"));
    if (!existing) return c.json({ error: "Alert rule not found." }, 404);
    await requireProjectAccess(c, existing.projectId);
    const deleted = await ruleStore.delete(existing.id);
    if (!deleted) return c.json({ error: "Alert rule not found." }, 404);
    return c.json({ deleted: true });
  });

  app.get("/history", async (c) => {
    if (!historyStore) {
      return c.json({ error: "Alert history store is not configured." }, 503);
    }
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    await requireProjectAccess(c, projectId);
    const limit = Number(c.req.query("limit") ?? "50");
    return c.json({
      history: await historyStore.list(
        projectId,
        Number.isFinite(limit) ? limit : 50,
      ),
    });
  });

  return app;
}
