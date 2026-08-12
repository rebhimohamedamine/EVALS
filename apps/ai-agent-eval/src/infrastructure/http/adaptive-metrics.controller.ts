import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AdaptiveMetricService } from "../../application/adaptive-metric.service";
import type { RecalculateAdaptiveMetricUseCase } from "../../application/use-cases/recalculate-adaptive-metric.use-case";
import { RecalculateAdaptiveMetricError } from "../../application/use-cases/recalculate-adaptive-metric.use-case";
import type { RetuneAdaptiveMetricUseCase } from "../../application/use-cases/retune-adaptive-metric.use-case";
import {
  RetuneMissingActiveVersionError,
  RetuneNotReadyError,
} from "../../application/use-cases/retune-adaptive-metric.use-case";
import { createAdaptiveMetricVersionSchema } from "../../domain/adaptive-metric";
import { importAdaptiveMetricSchema } from "../../domain/metric-calibration";
import type { ExportAdaptiveMetricUseCase } from "../../application/use-cases/export-import-adaptive-metric.use-case";
import type { ImportAdaptiveMetricUseCase } from "../../application/use-cases/export-import-adaptive-metric.use-case";
import type { MetricRecalculationStore } from "../persistence/metric-recalculation.store";
import { apiKeyIdForSecret } from "../queue/api-key-reference";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import type { AuthVariables } from "./auth.middleware";
import { requireProjectAccess } from "./project-auth";

const projectQuerySchema = z.object({
  projectId: z.string().min(1),
});

const metricNameParamsSchema = z.object({
  metricName: z.string().min(1),
});

const metricIdParamsSchema = z.object({
  metricId: z.string().uuid(),
});

const versionParamsSchema = z.object({
  metricId: z.string().uuid(),
  versionId: z.string().uuid(),
});

const asyncQuerySchema = projectQuerySchema.extend({
  async: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

const activateQuerySchema = z.object({
  projectId: z.string().min(1).optional(),
  async: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
  recalculate: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
});

function actorFromRequest(c: {
  req: { header: (name: string) => string | undefined };
}): string {
  return c.req.header("x-user-id")?.trim() || "system";
}

function isMetricAdmin(c: {
  req: { header: (name: string) => string | undefined };
}): boolean {
  const role = c.req.header("x-user-role")?.trim().toLowerCase();
  return role === "admin" || role === "owner";
}

export function createAdaptiveMetricRoutes(
  service: AdaptiveMetricService,
  retuneAdaptiveMetric: RetuneAdaptiveMetricUseCase,
  recalculateAdaptiveMetric: RecalculateAdaptiveMetricUseCase,
  recalculationStore: MetricRecalculationStore,
  exportAdaptiveMetric: ExportAdaptiveMetricUseCase,
  importAdaptiveMetric: ImportAdaptiveMetricUseCase,
) {
  const app = new Hono<{ Variables: AuthVariables }>();

  async function authorizeMetricId(c: any, metricId: string) {
    const metric = await service.getMetric(metricId);
    if (!metric) return null;
    await requireProjectAccess(c, metric.projectId);
    return metric;
  }

  app.get("/", zValidator("query", projectQuerySchema), async (c) => {
    const { projectId } = c.req.valid("query");
    await requireProjectAccess(c, projectId);
    const metrics = await service.list(projectId);
    return c.json({ metrics });
  });

  app.post(
    "/by-name/:metricName/retune",
    zValidator("param", metricNameParamsSchema),
    zValidator("query", asyncQuerySchema),
    async (c) => {
      const { metricName } = c.req.valid("param");
      const { projectId, async: runAsync } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const createdBy = actorFromRequest(c);

      if (runAsync) {
        const jobId = await enqueueJob({
          name: JOB_NAMES.METRIC_RETUNE,
          payload: { projectId, metricName, createdBy },
        });
        return c.json({ queued: true, jobId }, 202);
      }

      try {
        const result = await retuneAdaptiveMetric.execute({
          projectId,
          metricName,
          createdBy,
        });
        return c.json({
          queued: false,
          metricId: result.metricId,
          metricName: result.metricName,
          previousVersion: result.previousVersion,
          version: result.draftVersion,
          changelog: result.proposal.changelog,
          mode: result.proposal.mode,
        });
      } catch (err) {
        if (err instanceof RetuneNotReadyError || err instanceof RetuneMissingActiveVersionError) {
          return c.json({ error: err.message }, 400);
        }
        throw err;
      }
    },
  );

  app.post(
    "/by-name/:metricName/recalculate",
    zValidator("param", metricNameParamsSchema),
    zValidator("query", asyncQuerySchema),
    async (c) => {
      const { metricName } = c.req.valid("param");
      const { projectId, async: runAsync } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const createdBy = actorFromRequest(c);
      const apiKey = c.get("apiKey");

      if (runAsync) {
        const jobId = await enqueueJob({
          name: JOB_NAMES.METRIC_RECALCULATE,
          payload: {
            projectId,
            metricName,
            apiKeyId: apiKeyIdForSecret(apiKey),
            createdBy,
          },
        });
        return c.json({ queued: true, jobId }, 202);
      }

      try {
        const run = await recalculateAdaptiveMetric.execute({
          projectId,
          metricName,
          apiKey,
          createdBy,
        });
        return c.json({ queued: false, run });
      } catch (err) {
        if (err instanceof RecalculateAdaptiveMetricError) {
          return c.json({ error: err.message }, 400);
        }
        throw err;
      }
    },
  );

  app.get(
    "/by-name/:metricName/recalculations",
    zValidator("param", metricNameParamsSchema),
    zValidator("query", projectQuerySchema),
    async (c) => {
      const { metricName } = c.req.valid("param");
      const { projectId } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const runs = await recalculationStore.list({ projectId, metricName });
      return c.json({ runs });
    },
  );

  app.get(
    "/by-name/:metricName/export",
    zValidator("param", metricNameParamsSchema),
    zValidator("query", projectQuerySchema),
    async (c) => {
      const { metricName } = c.req.valid("param");
      const { projectId } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const payload = await exportAdaptiveMetric.execute(projectId, metricName);
      return c.json({ export: payload });
    },
  );

  app.post(
    "/import",
    zValidator("query", projectQuerySchema),
    zValidator("json", importAdaptiveMetricSchema),
    async (c) => {
      const { projectId } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const body = c.req.valid("json");
      const result = await importAdaptiveMetric.execute({
        projectId,
        input: body,
        createdBy: actorFromRequest(c),
      });
      return c.json(result, 201);
    },
  );

  app.get(
    "/by-name/:metricName",
    zValidator("param", metricNameParamsSchema),
    zValidator("query", projectQuerySchema),
    async (c) => {
      const { metricName } = c.req.valid("param");
      const { projectId } = c.req.valid("query");
      await requireProjectAccess(c, projectId);
      const metric = await service.getOrCreate(
        projectId,
        metricName,
        actorFromRequest(c),
      );
      return c.json({ metric });
    },
  );

  app.get(
    "/:metricId/versions",
    zValidator("param", metricIdParamsSchema),
    async (c) => {
      const { metricId } = c.req.valid("param");
      const metric = await authorizeMetricId(c, metricId);
      if (!metric) return c.json({ error: "Metric not found." }, 404);
      const versions = await service.listVersions(metricId);
      return c.json({ versions });
    },
  );

  app.post(
    "/:metricId/versions",
    zValidator("param", metricIdParamsSchema),
    zValidator("json", createAdaptiveMetricVersionSchema.omit({ createdBy: true })),
    async (c) => {
      const { metricId } = c.req.valid("param");
      const metric = await authorizeMetricId(c, metricId);
      if (!metric) return c.json({ error: "Metric not found." }, 404);
      const body = c.req.valid("json");
      const version = await service.createVersion(metricId, body, actorFromRequest(c));
      return c.json({ version }, 201);
    },
  );

  app.post(
    "/:metricId/versions/:versionId/activate",
    zValidator("param", versionParamsSchema),
    zValidator("query", activateQuerySchema),
    async (c) => {
      if (!isMetricAdmin(c)) {
        return c.json({ error: "Admin role required to activate metric versions." }, 403);
      }
      const { metricId, versionId } = c.req.valid("param");
      const { projectId, recalculate, async: runAsync } = c.req.valid("query");
      const metric = await authorizeMetricId(c, metricId);
      if (!metric) return c.json({ error: "Metric not found." }, 404);
      if (projectId) await requireProjectAccess(c, projectId);
      const createdBy = actorFromRequest(c);
      const version = await service.activateVersion(metricId, versionId);

      if (!recalculate || !projectId) {
        return c.json({ version });
      }

      const apiKey = c.get("apiKey");
      if (runAsync) {
        const jobId = await enqueueJob({
          name: JOB_NAMES.METRIC_RECALCULATE,
          payload: {
            projectId,
            metricName: metric.name,
            apiKeyId: apiKeyIdForSecret(apiKey),
            createdBy,
            versionId,
          },
        });
        return c.json({ version, recalculation: { queued: true, jobId } });
      }

      try {
        const run = await recalculateAdaptiveMetric.execute({
          projectId,
          metricName: metric.name,
          apiKey,
          createdBy,
          versionId,
        });
        return c.json({ version, recalculation: { queued: false, run } });
      } catch (err) {
        const message =
          err instanceof RecalculateAdaptiveMetricError
            ? err.message
            : err instanceof Error
              ? err.message
              : "Recalculation failed";
        return c.json({ version, recalculation: { error: message } });
      }
    },
  );

  return app;
}
