import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getApiBaseUrl,
  getDashboardApiKey,
  withAuthHeaders,
} from "@/lib/api/auth-headers";

describe("auth-headers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("getApiBaseUrl", () => {
    it("returns the default base url when no env var is configured", () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      expect(getApiBaseUrl()).toBe("http://localhost:4097");
    });

    it("uses the configured env var and strips trailing slashes", () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com///");
      expect(getApiBaseUrl()).toBe("https://api.example.com");
    });

    it("strips a trailing /dashboard segment", () => {
      vi.stubEnv(
        "NEXT_PUBLIC_EVALS_API_BASE_URL",
        "https://api.example.com/dashboard",
      );
      expect(getApiBaseUrl()).toBe("https://api.example.com");
    });

    it("ignores a blank/whitespace-only env var", () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "   ");
      expect(getApiBaseUrl()).toBe("http://localhost:4097");
    });
  });

  describe("getDashboardApiKey", () => {
    it("defaults to local-dev when nothing is configured", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "");
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_KEY", "");
      expect(getDashboardApiKey()).toBe("local-dev");
    });

    it("uses NEXT_PUBLIC_DASHBOARD_API_KEY when set", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "dashboard-secret");
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_KEY", "evals-secret");
      expect(getDashboardApiKey()).toBe("dashboard-secret");
    });

    it("falls back to NEXT_PUBLIC_EVALS_API_KEY when dashboard key is unset", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", undefined);
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_KEY", "evals-secret");
      expect(getDashboardApiKey()).toBe("evals-secret");
    });

    it("does NOT fall back when dashboard key is an empty string rather than unset", () => {
      // `??` only falls through on null/undefined, so an explicitly empty
      // (as opposed to absent) NEXT_PUBLIC_DASHBOARD_API_KEY short-circuits
      // straight to the local-dev default instead of checking the evals key.
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "");
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_KEY", "evals-secret");
      expect(getDashboardApiKey()).toBe("local-dev");
    });
  });

  describe("withAuthHeaders", () => {
    it("returns a bearer Authorization header using the resolved api key", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "");
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_KEY", "");
      expect(withAuthHeaders()).toEqual({
        Authorization: "Bearer local-dev",
      });
    });

    it("merges provided headers alongside the Authorization header", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "my-key");
      expect(
        withAuthHeaders({ "content-type": "application/json" }),
      ).toEqual({
        Authorization: "Bearer my-key",
        "content-type": "application/json",
      });
    });

    it("allows provided headers to override the Authorization value", () => {
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "my-key");
      expect(
        withAuthHeaders({ Authorization: "Bearer custom-override" }),
      ).toEqual({
        Authorization: "Bearer custom-override",
      });
    });
  });
});
