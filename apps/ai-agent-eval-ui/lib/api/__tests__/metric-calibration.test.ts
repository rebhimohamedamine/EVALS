import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchMetricCalibrationDashboard,
  fetchMetricCalibrationDetail,
} from "@/lib/api/metric-calibration";

function jsonResponse(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: vi.fn(async () => body),
    text: vi.fn(async () => (typeof body === "string" ? body : JSON.stringify(body))),
  } as unknown as Response;
}

describe("metric-calibration", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchMetricCalibrationDashboard", () => {
    it("requests the dashboard endpoint with the resolved base url, auth headers, and projectId query", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "my-key");

      const metrics = [
        {
          metricName: "correctness",
          level: "trace" as const,
          feedbackTotal: 10,
          agree: 8,
          disagree: 2,
          agreementRate: 0.8,
          readyForRetune: true,
          activeVersion: null,
          draftCount: 1,
        },
      ];
      const mockFetch = vi.fn(async () => jsonResponse({ metrics }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchMetricCalibrationDashboard("proj-1");

      expect(result).toEqual(metrics);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.origin).toBe("https://api.example.com");
      expect(parsed.pathname).toBe("/metrics/calibration/dashboard");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(options).toMatchObject({
        cache: "no-store",
        headers: {
          Authorization: "Bearer my-key",
          "x-user-id": "local-user",
          "x-user-role": "admin",
        },
      });
    });

    it("URL-encodes special characters in the projectId", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ metrics: [] }));
      vi.stubGlobal("fetch", mockFetch);

      await fetchMetricCalibrationDashboard("proj a/b");

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("projectId")).toBe("proj a/b");
      expect(parsed.origin).toBe("http://localhost:4097");
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("boom", { ok: false, status: 500 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(fetchMetricCalibrationDashboard("proj-1")).rejects.toThrow(
        "Metric calibration API failed (500): boom",
      );
    });
  });

  describe("fetchMetricCalibrationDetail", () => {
    it("requests the metric-specific endpoint with metricName in the path and projectId in the query", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const calibration = {
        metricName: "reasoning",
        level: "span" as const,
        feedbackTotal: 5,
        agree: 3,
        disagree: 2,
        agreementRate: 0.6,
        readyForRetune: false,
        activeVersion: null,
        draftCount: 0,
        versionStats: [],
        topDisagreements: [],
        versions: [],
      };
      const mockFetch = vi.fn(async () =>
        jsonResponse({ calibration }),
      );
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchMetricCalibrationDetail({
        projectId: "proj-1",
        metricName: "reasoning/score",
      });

      expect(result).toEqual(calibration);

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/metrics/calibration/reasoning%2Fscore");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
    });
  });
});
