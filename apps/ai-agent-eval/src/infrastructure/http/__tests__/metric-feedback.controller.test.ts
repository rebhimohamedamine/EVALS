import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import type { MetricFeedbackService } from "../../../application/metric-feedback.service";
import { createFakeAuthService } from "../../../application/__tests__/auth-fakes";
import {
  SESSION_COOKIE_NAME,
  sessionOrIdentityMiddleware,
} from "../auth.middleware";
import { createMetricFeedbackRoutes } from "../metric-feedback.controller";
import { setAuthServiceForProjectAuth } from "../project-auth";

class SpyMetricFeedbackService implements Pick<MetricFeedbackService, "submit" | "list" | "summary"> {
  lastReviewerId: string | null = null;

  async submit(input: { reviewerId: string }) {
    this.lastReviewerId = input.reviewerId;
    return {
      id: "fb-1",
      projectId: "proj-a",
      metricName: "accuracy",
      sourceType: "eval_run" as const,
      sourceId: "run-1",
      entityLevel: "case" as const,
      entityId: "case-1",
      verdict: "agree" as const,
      reviewerId: input.reviewerId,
      createdAt: new Date().toISOString(),
    };
  }

  async list() {
    return [];
  }

  async summary() {
    return {
      metricName: "accuracy",
      total: 0,
      agree: 0,
      disagree: 0,
      readyForRetune: false,
    };
  }
}

describe("metric-feedback.controller — actor resolution", () => {
  let service: SpyMetricFeedbackService;
  let authCtx: ReturnType<typeof createFakeAuthService>;
  let app: Hono;

  beforeEach(async () => {
    service = new SpyMetricFeedbackService();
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

    app = new Hono();
    app.use("/metrics/feedback/*", sessionOrIdentityMiddleware(authCtx.authService));
    app.route("/metrics/feedback", createMetricFeedbackRoutes(service as unknown as MetricFeedbackService));
  });

  it("derives reviewerId from the session user, ignoring a spoofed x-user-id header", async () => {
    const session = await authCtx.authService.login({
      email: "viewer@example.com",
      password: "password12",
    });

    const res = await app.request("/metrics/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        "x-user-id": "someone-else",
      },
      body: JSON.stringify({
        projectId: "proj-a",
        metricName: "accuracy",
        sourceType: "eval_run",
        sourceId: "run-1",
        entityLevel: "case",
        entityId: "case-1",
        verdict: "agree",
      }),
    });

    expect(res.status).toBe(201);
    expect(service.lastReviewerId).toBe(session.user.id);
  });
});
