import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAnnotationRoutes } from "../annotation.controller";
import { AnnotationService, type AnnotationActor } from "../annotation.service";
import type { Annotation } from "../annotation.model";
import { bearerAuthMiddleware } from "../../infrastructure/http/auth.middleware";
import { createFakeAuthService } from "../../application/__tests__/auth-fakes";

// Spies on the actor AnnotationService.createAnnotation receives, without
// touching a real store or trace repository.
class SpyAnnotationService extends AnnotationService {
  lastActor: AnnotationActor | null = null;

  constructor() {
    super(undefined as never, undefined as never);
  }

  override async createAnnotation(
    input: { trace_id: string; key: string; type: "freeform"; value: string },
    actor: AnnotationActor,
  ): Promise<Annotation> {
    this.lastActor = actor;
    return {
      id: "annotation-1",
      trace_id: input.trace_id,
      type: input.type,
      key: input.key,
      value: input.value,
      created_at: new Date().toISOString(),
      created_by: actor.userId,
    };
  }
}

describe("annotation.controller — actor resolution", () => {
  const originalEnv = { ...process.env };
  let service: SpyAnnotationService;
  let authCtx: ReturnType<typeof createFakeAuthService>;
  let app: Hono;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env["PROJECT_API_KEYS"];
    delete process.env["ADMIN_API_KEY"];
    delete process.env["DASHBOARD_API_KEY"];

    service = new SpyAnnotationService();
    authCtx = createFakeAuthService();

    // Mirrors exactly how server.ts mounts this router: bearerAuthMiddleware
    // gates the whole group before any request reaches the controller.
    app = new Hono();
    app.use("/annotations/*", bearerAuthMiddleware(authCtx.apiKeyStore));
    app.route("/annotations", createAnnotationRoutes(service, authCtx.authService));
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  async function postAnnotation(headers: Record<string, string>) {
    return app.request("/annotations", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({
        trace_id: "trace-1",
        key: "note",
        type: "freeform",
        value: "looks fine",
      }),
    });
  }

  it("ignores a self-declared x-user-role: admin header from a non-admin, project-scoped key", async () => {
    await authCtx.projectMemberStore.upsert("proj-a", "user-1", "viewer");
    const created = await authCtx.apiKeyStore.create({
      name: "scoped",
      projectId: "proj-a",
      createdBy: null,
    });

    const res = await postAnnotation({
      authorization: `Bearer ${created.secret}`,
      "x-user-role": "admin", // attempted spoof — must be ignored
      "x-user-id": "someone-else", // attempted impersonation — must be ignored
    });

    expect(res.status).toBe(201);
    expect(service.lastActor?.role).toBe("annotator"); // scoped, non-unrestricted key -> not site admin
    expect(service.lastActor?.userId).not.toBe("someone-else");
  });

  it("derives admin role from a DB unrestricted API key, not from headers", async () => {
    const unrestricted = await authCtx.apiKeyStore.create({
      name: "unrestricted",
      projectId: null,
      orgId: null,
      createdBy: null,
    });
    const res = await postAnnotation({
      authorization: `Bearer ${unrestricted.secret}`,
    });

    expect(res.status).toBe(201);
    expect(service.lastActor?.role).toBe("admin");
  });

  it("derives admin role for a DB-issued unrestricted API key too", async () => {
    const created = await authCtx.apiKeyStore.create({ name: "ci", createdBy: null });

    const res = await postAnnotation({ authorization: `Bearer ${created.secret}` });

    expect(res.status).toBe(201);
    expect(service.lastActor?.role).toBe("admin");
  });

  it("rejects the request before it ever reaches the controller when no key is presented", async () => {
    const res = await postAnnotation({ "x-user-role": "admin", "x-user-id": "attacker" });

    expect(res.status).toBe(401);
    expect(service.lastActor).toBeNull();
  });
});
