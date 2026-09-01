import { expect } from "vitest";
import type { Hono } from "hono";

export type IntegrationAuth = {
  apiKey: string;
  sessionCookie: string;
};

/** Bootstrap first admin and return DB-minted integrator key + session cookie. */
export async function bootstrapIntegrationAuth(app: Hono): Promise<IntegrationAuth> {
  const response = await app.request("/auth/bootstrap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@integration.test",
      password: "correct-horse",
    }),
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as {
    integratorApiKey?: { secret: string };
  };
  const apiKey = body.integratorApiKey?.secret;
  expect(apiKey).toBeTruthy();
  const setCookie = response.headers.get("set-cookie") ?? "";
  const sessionCookie = setCookie.split(";")[0] ?? "";
  return { apiKey: apiKey!, sessionCookie };
}

export function bearerHeaders(apiKey: string, extra?: Record<string, string>) {
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    ...extra,
  };
}
