import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  getAdminApiKey,
  getEvalApiKeyFromEnv,
  isValidApiKey,
  listConfiguredApiKeys,
} from "../project-scope";

describe("project-scope", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.EVAL_API_KEY;
    delete process.env.ADMIN_API_KEY;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("reads EVAL_API_KEY from env", () => {
    process.env.EVAL_API_KEY = "minted-key";
    expect(getEvalApiKeyFromEnv()).toBe("minted-key");
    expect(isValidApiKey("minted-key")).toBe(true);
    expect(listConfiguredApiKeys()).toEqual(["minted-key"]);
  });

  it("includes ADMIN_API_KEY separately from integrator keys", () => {
    process.env.EVAL_API_KEY = "eval-key";
    process.env.ADMIN_API_KEY = "admin-key";
    expect(getAdminApiKey()).toBe("admin-key");
    expect(listConfiguredApiKeys()).toEqual(["eval-key", "admin-key"]);
    expect(isValidApiKey("admin-key")).toBe(true);
    expect(isValidApiKey("unknown")).toBe(false);
  });
});
