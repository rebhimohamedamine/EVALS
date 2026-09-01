import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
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

  describe("withAuthHeaders", () => {
    it("never attaches an Authorization header in the browser", () => {
      expect(withAuthHeaders()).toEqual({});
    });

    it("passes other headers through untouched", () => {
      expect(withAuthHeaders({ "content-type": "application/json" })).toEqual({
        "content-type": "application/json",
      });
    });

    describe("when running server-side (no window)", () => {
      const originalWindow = globalThis.window;

      afterEach(() => {
        globalThis.window = originalWindow;
      });

      it("does not inject a shared API key server-side", () => {
        // @ts-expect-error simulating a server (non-browser) execution context
        delete globalThis.window;
        expect(withAuthHeaders()).toEqual({});
      });

      it("merges provided headers without adding Authorization", () => {
        // @ts-expect-error simulating a server (non-browser) execution context
        delete globalThis.window;
        expect(
          withAuthHeaders({ "content-type": "application/json" }),
        ).toEqual({
          "content-type": "application/json",
        });
      });
    });
  });

  describe("withForwardedSessionHeaders", () => {
    it("returns headers unchanged for SSR cookie forwarding", () => {
      expect(withForwardedSessionHeaders({ "cookie": "qwery_session=abc" })).toEqual({
        cookie: "qwery_session=abc",
      });
    });
  });
});
