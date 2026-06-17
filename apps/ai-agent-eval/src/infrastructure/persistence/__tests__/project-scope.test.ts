import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  assertProjectAccess,
  resolveProjectFromApiKey,
} from "../project-scope";

describe("project-scope", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.PROJECT_API_KEYS;
    process.env.DASHBOARD_API_KEY = "local-dev";
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("maps dashboard key to default project when no mapping is configured", () => {
    expect(resolveProjectFromApiKey("local-dev")).toBe("default");
    expect(assertProjectAccess({ apiKey: "local-dev", projectId: "demo" })).toBe(
      "demo",
    );
  });

  it("rejects cross-project access when PROJECT_API_KEYS is configured", () => {
    process.env.PROJECT_API_KEYS = JSON.stringify({
      "key-a": "project-a",
      "key-b": "project-b",
    });

    expect(resolveProjectFromApiKey("key-a")).toBe("project-a");
    expect(() =>
      assertProjectAccess({ apiKey: "key-a", projectId: "project-b" }),
    ).toThrow(/Access denied/);
  });
});
