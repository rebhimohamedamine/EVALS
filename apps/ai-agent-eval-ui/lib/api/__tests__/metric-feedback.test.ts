import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchMetricFeedback,
  fetchMetricFeedbackSummary,
  submitMetricFeedback,
  type SubmitMetricFeedbackInput,
} from "@/lib/api/metric-feedback";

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

describe("metric-feedback", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("submitMetricFeedback", () => {
    it("POSTs the input as JSON with auth + annotator headers and unwraps the feedback envelope", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "my-key");

      const feedback = {
        id: "fb-1",
        projectId: "proj-1",
        metricName: "correctness",
        sourceType: "eval_run" as const,
        sourceId: "run-1",
        entityLevel: "case" as const,
        entityId: "case-1",
        verdict: "agree" as const,
        reviewerId: "local-user",
        createdAt: "2024-01-01T00:00:00Z",
      };
      const mockFetch = vi.fn(async () => jsonResponse({ feedback }));
      vi.stubGlobal("fetch", mockFetch);

      const input: SubmitMetricFeedbackInput = {
        projectId: "proj-1",
        metricName: "correctness",
        sourceType: "eval_run",
        sourceId: "run-1",
        entityLevel: "case",
        entityId: "case-1",
        verdict: "agree",
      };

      const result = await submitMetricFeedback(input);

      expect(result).toEqual(feedback);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.origin).toBe("https://api.example.com");
      expect(parsed.pathname).toBe("/metrics/feedback");
      expect(options).toMatchObject({
        cache: "no-store",
        method: "POST",
        body: JSON.stringify(input),
        headers: {
          Authorization: "Bearer my-key",
          "content-type": "application/json",
          "x-user-id": "local-user",
          "x-user-role": "annotator",
        },
      });
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("invalid verdict", { ok: false, status: 400 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        submitMetricFeedback({
          projectId: "p1",
          metricName: "m1",
          sourceType: "monitor",
          sourceId: "s1",
          entityLevel: "trace",
          entityId: "e1",
          verdict: "disagree",
        }),
      ).rejects.toThrow("Metric feedback API failed (400): invalid verdict");
    });
  });

  describe("fetchMetricFeedbackSummary", () => {
    it("requests the summary endpoint with projectId and metricName query params", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const summary = {
        metricName: "correctness",
        total: 20,
        agree: 15,
        disagree: 5,
        readyForRetune: true,
      };
      const mockFetch = vi.fn(async () => jsonResponse({ summary }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchMetricFeedbackSummary({
        projectId: "proj-1",
        metricName: "correctness",
      });

      expect(result).toEqual(summary);

      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/metrics/feedback/summary");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(parsed.searchParams.get("metricName")).toBe("correctness");
      expect(options).toMatchObject({ cache: "no-store" });
    });
  });

  describe("fetchMetricFeedback", () => {
    it("includes optional verdict and limit (stringified) query params when provided", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ feedback: [] }));
      vi.stubGlobal("fetch", mockFetch);

      await fetchMetricFeedback({
        projectId: "proj-1",
        metricName: "correctness",
        verdict: "disagree",
        limit: 25,
      });

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(parsed.searchParams.get("metricName")).toBe("correctness");
      expect(parsed.searchParams.get("verdict")).toBe("disagree");
      expect(parsed.searchParams.get("limit")).toBe("25");
    });

    it("omits optional query params when not provided and returns the feedback array", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const feedbackList = [
        {
          id: "fb-1",
          projectId: "proj-1",
          metricName: "correctness",
          sourceType: "eval_run" as const,
          sourceId: "run-1",
          entityLevel: "case" as const,
          entityId: "case-1",
          verdict: "agree" as const,
          reviewerId: "local-user",
          createdAt: "2024-01-01T00:00:00Z",
        },
      ];
      const mockFetch = vi.fn(async () =>
        jsonResponse({ feedback: feedbackList }),
      );
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchMetricFeedback({ projectId: "proj-1" });

      expect(result).toEqual(feedbackList);

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(parsed.searchParams.has("metricName")).toBe(false);
      expect(parsed.searchParams.has("verdict")).toBe(false);
      expect(parsed.searchParams.has("limit")).toBe(false);
    });
  });
});
