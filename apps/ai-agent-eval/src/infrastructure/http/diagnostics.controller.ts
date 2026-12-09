import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AuthService } from "../../application/auth.service";
import type { AuthenticatedIdentity } from "../../domain/user";
import type { RunDiagnosticScanUseCase } from "../../application/use-cases/run-diagnostic-scan.use-case";
import type { DiagnosticStore } from "../persistence/diagnostic.store";
import type { AuthVariables } from "./auth.middleware";
import {
  ProjectAccessDeniedError,
  requireProjectAccess,
} from "./project-auth";
import { enqueuePgBossJob } from "../queue/pg-boss-queue";
import { JOB_NAMES } from "../queue/queue.types";

export type DiagnosticsRouteDeps = {
  store: DiagnosticStore;
  runScan: RunDiagnosticScanUseCase;
  authService: AuthService;
};

export function createDiagnosticsRoutes(deps: DiagnosticsRouteDeps): Hono<{
  Variables: AuthVariables;
}> {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.get("/settings", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required" }, 400);
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) return c.json({ error: "Authentication required" }, 401);
    try {
      await requireProjectAccess(c, projectId);
      await deps.authService.requireProjectRole(identity, projectId, "viewer");
      const settings = await deps.store.getSettings(projectId);
      return c.json({ settings });
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }
  });

  app.patch(
    "/settings",
    zValidator(
      "json",
      z.object({
        projectId: z.string().min(1),
        enabled: z.boolean().optional(),
        dailyEnabled: z.boolean().optional(),
      }),
    ),
    async (c) => {
      const body = c.req.valid("json");
      const identity = c.get("identity") as AuthenticatedIdentity | undefined;
      if (!identity) return c.json({ error: "Authentication required" }, 401);
      try {
        await requireProjectAccess(c, body.projectId);
        await deps.authService.requireProjectRole(
          identity,
          body.projectId,
          "viewer",
        );
        const settings = await deps.store.upsertSettings(body);
        return c.json({ settings });
      } catch (error) {
        if (error instanceof ProjectAccessDeniedError) {
          return c.json({ error: "Project access denied" }, 403);
        }
        throw error;
      }
    },
  );

  app.get("/issues", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required" }, 400);
    const status = c.req.query("status");
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) return c.json({ error: "Authentication required" }, 401);
    try {
      await requireProjectAccess(c, projectId);
      await deps.authService.requireProjectRole(identity, projectId, "viewer");
      const issues = await deps.store.listIssues({
        projectId,
        status:
          status === "open" || status === "resolved" ? status : undefined,
      });
      return c.json({ issues });
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }
  });

  app.get("/issues/:id", async (c) => {
    const id = c.req.param("id");
    const issue = await deps.store.getIssue(id);
    if (!issue) return c.json({ error: "Issue not found" }, 404);
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) return c.json({ error: "Authentication required" }, 401);
    try {
      await requireProjectAccess(c, issue.projectId);
      await deps.authService.requireProjectRole(
        identity,
        issue.projectId,
        "viewer",
      );
      return c.json({ issue });
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }
  });

  app.post("/issues/:id/resolve", async (c) => {
    const id = c.req.param("id");
    const existing = await deps.store.getIssue(id);
    if (!existing) return c.json({ error: "Issue not found" }, 404);
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) return c.json({ error: "Authentication required" }, 401);
    try {
      await requireProjectAccess(c, existing.projectId);
      await deps.authService.requireProjectRole(
        identity,
        existing.projectId,
        "viewer",
      );
      const issue = await deps.store.setIssueStatus(id, "resolved");
      return c.json({ issue });
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }
  });

  app.post("/issues/:id/reopen", async (c) => {
    const id = c.req.param("id");
    const existing = await deps.store.getIssue(id);
    if (!existing) return c.json({ error: "Issue not found" }, 404);
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) return c.json({ error: "Authentication required" }, 401);
    try {
      await requireProjectAccess(c, existing.projectId);
      await deps.authService.requireProjectRole(
        identity,
        existing.projectId,
        "viewer",
      );
      const issue = await deps.store.setIssueStatus(id, "open");
      return c.json({ issue });
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }
  });

  app.get("/scans", async (c) => {
    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required" }, 400);
    const identity = c.get("identity") as AuthenticatedIdentity | undefined;
    if (!identity) return c.json({ error: "Authentication required" }, 401);
    try {
      await requireProjectAccess(c, projectId);
      await deps.authService.requireProjectRole(identity, projectId, "viewer");
      const scans = await deps.store.listScans(projectId);
      return c.json({ scans });
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Project access denied" }, 403);
      }
      throw error;
    }
  });

  app.post(
    "/scans",
    zValidator(
      "json",
      z.object({
        projectId: z.string().min(1),
        async: z.boolean().optional(),
      }),
    ),
    async (c) => {
      const body = c.req.valid("json");
      const identity = c.get("identity") as AuthenticatedIdentity | undefined;
      if (!identity) return c.json({ error: "Authentication required" }, 401);
      try {
        await requireProjectAccess(c, body.projectId);
        await deps.authService.requireProjectRole(
          identity,
          body.projectId,
          "viewer",
        );

        if (body.async) {
          const jobId = await enqueuePgBossJob({
            name: JOB_NAMES.DIAGNOSTIC_SCAN,
            payload: { projectId: body.projectId },
          });
          return c.json({ queued: true, jobId }, 202);
        }

        const result = await deps.runScan.execute({
          projectId: body.projectId,
          apiKey: c.get("apiKey") ?? "",
        });
        return c.json(result);
      } catch (error) {
        if (error instanceof ProjectAccessDeniedError) {
          return c.json({ error: "Project access denied" }, 403);
        }
        const message =
          error instanceof Error ? error.message : "Diagnostic scan failed";
        return c.json({ error: message }, 500);
      }
    },
  );

  return app;
}
