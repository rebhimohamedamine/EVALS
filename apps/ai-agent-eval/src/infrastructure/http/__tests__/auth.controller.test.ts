import { beforeEach, describe, expect, it } from "vitest";
import { createAuthRoutes } from "../auth.controller";
import { createFakeAuthService } from "../../../application/__tests__/auth-fakes";

function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  if (!setCookie) throw new Error("Expected a Set-Cookie header");
  return setCookie.split(";")[0] as string; // "qwery_session=<token>"
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return response.json() as Promise<Record<string, unknown>>;
}

describe("auth.controller", () => {
  let ctx: ReturnType<typeof createFakeAuthService>;
  let app: ReturnType<typeof createAuthRoutes>;

  beforeEach(() => {
    ctx = createFakeAuthService();
    app = createAuthRoutes(ctx.authService);
  });

  it("reports needsBootstrap before and after the first admin is created", async () => {
    const before = await app.request("/needs-bootstrap");
    expect((await json(before)).needsBootstrap).toBe(true);

    await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });

    const after = await app.request("/needs-bootstrap");
    expect((await json(after)).needsBootstrap).toBe(false);
  });

  it("bootstraps once, then refuses a second bootstrap with 409", async () => {
    const first = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });
    expect(first.status).toBe(201);
    expect(first.headers.get("set-cookie")).toContain("qwery_session=");

    const second = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "someone-else@example.com", password: "correct-horse" }),
    });
    expect(second.status).toBe(409);
  });

  it("signs up a non-admin account without consuming the bootstrap slot", async () => {
    const signupRes = await app.request("/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "person@example.com", password: "correct-horse" }),
    });
    expect(signupRes.status).toBe(201);
    const signupBody = await json(signupRes);
    expect((signupBody.user as Record<string, unknown>).isSiteAdmin).toBe(false);
    expect(signupRes.headers.get("set-cookie")).toContain("qwery_session=");

    const stillNeedsBootstrap = await app.request("/needs-bootstrap");
    const stillNeedsBootstrapBody = await json(stillNeedsBootstrap);
    expect(stillNeedsBootstrapBody.needsBootstrap).toBe(true);
    // Once any account exists, the instance is no longer "fresh" — the
    // login page must not default a new visitor into becoming site admin.
    expect(stillNeedsBootstrapBody.isFreshInstance).toBe(false);

    const bootstrapRes = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });
    expect(bootstrapRes.status).toBe(201);
  });

  it("rejects login with the wrong password", async () => {
    await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });

    const res = await app.request("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "wrong" }),
    });

    expect(res.status).toBe(401);
  });

  it("rejects /me without a session or API key", async () => {
    const res = await app.request("/me");
    expect(res.status).toBe(401);
  });

  it("resolves /me from the session cookie set by bootstrap", async () => {
    const bootstrapRes = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(bootstrapRes);

    const me = await app.request("/me", { headers: { cookie } });
    const body = await json(me);

    expect(me.status).toBe(200);
    expect((body.identity as Record<string, unknown>).isSiteAdmin).toBe(true);
  });

  it("logout clears the session so /me stops working", async () => {
    const bootstrapRes = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });
    const cookie = sessionCookieFrom(bootstrapRes);

    await app.request("/logout", { method: "POST", headers: { cookie } });

    const me = await app.request("/me", { headers: { cookie } });
    expect(me.status).toBe(401);
  });

  it("blocks a non-admin from creating an unrestricted API key, but allows the admin", async () => {
    const bootstrapRes = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });
    const adminCookie = sessionCookieFrom(bootstrapRes);

    const plainUser = await ctx.userStore.create({
      email: "plain@example.com",
      password: "correct-horse",
      isSiteAdmin: false,
    });
    const plainLogin = await app.request("/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "plain@example.com", password: "correct-horse" }),
    });
    const plainCookie = sessionCookieFrom(plainLogin);
    void plainUser;

    const denied = await app.request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: plainCookie },
      body: JSON.stringify({ name: "ci" }),
    });
    expect(denied.status).toBe(403);

    const allowed = await app.request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ name: "ci" }),
    });
    expect(allowed.status).toBe(201);
    const body = await json(allowed);
    expect(body.secret).toBeTruthy();
  });

  it("authenticates /me using a freshly issued API key", async () => {
    const bootstrapRes = await app.request("/bootstrap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "correct-horse" }),
    });
    const adminCookie = sessionCookieFrom(bootstrapRes);

    const created = await app.request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ name: "sdk" }),
    });
    const { secret } = await json(created);

    const me = await app.request("/me", { headers: { authorization: `Bearer ${secret}` } });
    const body = await json(me);

    expect(me.status).toBe(200);
    expect((body.identity as Record<string, unknown>).apiKeyId).toBeTruthy();
    expect((body.identity as Record<string, unknown>).userId).toBeNull();
  });
});
