import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdaptiveMetricService } from "../../../application/adaptive-metric.service";
import type { RecalculateAdaptiveMetricUseCase } from "../../../application/use-cases/recalculate-adaptive-metric.use-case";
import type { RetuneAdaptiveMetricUseCase } from "../../../application/use-cases/retune-adaptive-metric.use-case";
import type { ExportAdaptiveMetricUseCase } from "../../../application/use-cases/export-import-adaptive-metric.use-case";
import type { ImportAdaptiveMetricUseCase } from "../../../application/use-cases/export-import-adaptive-metric.use-case";
import type { MetricRecalculationStore } from "../../persistence/metric-recalculation.store";
import { ForbiddenError } from "../../../application/auth.service";
import { ProjectAccessDeniedError } from "../../persistence/project-scope";
import { createFakeAuthService } from "../../../application/__tests__/auth-fakes";
import {
  SESSION_COOKIE_NAME,
  sessionOrIdentityMiddleware,
} from "../auth.middleware";
import { createAdaptiveMetricRoutes } from "../adaptive-metrics.controller";
import { setAuthServiceForProjectAuth } from "../project-auth";

const metricId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";

const metric = {
  id: metricId,
  projectId: "proj-a",
  name: "accuracy",
  level: "span" as const,
  baseRubricId: "rubric-1",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("adaptive-metrics.controller — activate authorization", () => {
  let authCtx: ReturnType<typeof createFakeAuthService>;
  let app: Hono;
  let adaptiveMetricService: AdaptiveMetricService;

  beforeEach(async () => {
    authCtx = createFakeAuthService();
    setAuthServiceForProjectAuth(authCtx.authService);

    await authCtx.authService.bootstrapFirstAdmin({
      email: "admin@example.com",
      password: "password12",
    });
    const viewer = await authCtx.authService.signUp({
      email: "viewer@example.com",
      password: "password12",
    });
    await authCtx.projectMemberStore.upsert("proj-a", viewer.user.id, "viewer");

    adaptiveMetricService = {
      getMetric: vi.fn(async () => metric),
      activateVersion: vi.fn(async () => ({
        id: versionId,
        metricId,
        version: 2,
        status: "active" as const,
        systemPrompt: "system",
        criteriaPrompt: "criteria",
        evaluationMethod: "rubric" as const,
        fewShotExamples: [],
        feedbackCount: 0,
        createdBy: "admin",
        createdAt: new Date().toISOString(),
        activatedAt: new Date().toISOString(),
      })),
      list: vi.fn(async () => []),
      getOrCreate: vi.fn(async () => ({ ...metric, activeVersion: null })),
      listVersions: vi.fn(async () => []),
      createVersion: vi.fn(),
    } as unknown as AdaptiveMetricService;

    app = new Hono();
    app.onError((err, c) => {
      if (err instanceof ProjectAccessDeniedError || err instanceof ForbiddenError) {
        return c.json({ error: "Forbidden" }, 403);
      }
      throw err;
    });
    app.use("/metrics/adaptive/*", sessionOrIdentityMiddleware(authCtx.authService));
    app.route(
      "/metrics/adaptive",
      createAdaptiveMetricRoutes(
        adaptiveMetricService,
        {} as RetuneAdaptiveMetricUseCase,
        {} as RecalculateAdaptiveMetricUseCase,
        { list: vi.fn(async () => []) } as unknown as MetricRecalculationStore,
        {} as ExportAdaptiveMetricUseCase,
        {} as ImportAdaptiveMetricUseCase,
      ),
    );
  });

  async function activateAsViewer(extraHeaders: Record<string, string> = {}) {
    const session = await authCtx.authService.login({
      email: "viewer@example.com",
      password: "password12",
    });
    return app.request(
      `/metrics/adaptive/${metricId}/versions/${versionId}/activate?projectId=proj-a`,
      {
        method: "POST",
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
          ...extraHeaders,
        },
      },
    );
  }

  it("rejects activate for a project viewer even with a spoofed x-user-role: admin header", async () => {
    const res = await activateAsViewer({ "x-user-role": "admin", "x-user-id": "attacker" });
    expect(res.status).toBe(403);
    expect(adaptiveMetricService.activateVersion).not.toHaveBeenCalled();
  });

  it("allows activate for a project admin session", async () => {
    const admin = await authCtx.authService.signUp({
      email: "project-admin@example.com",
      password: "password12",
    });
    await authCtx.projectMemberStore.upsert("proj-a", admin.user.id, "admin");
    const session = await authCtx.authService.login({
      email: "project-admin@example.com",
      password: "password12",
    });

    const res = await app.request(
      `/metrics/adaptive/${metricId}/versions/${versionId}/activate?projectId=proj-a`,
      {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
      },
    );

    expect(res.status).toBe(200);
    expect(adaptiveMetricService.activateVersion).toHaveBeenCalledWith(metricId, versionId);
  });
});
