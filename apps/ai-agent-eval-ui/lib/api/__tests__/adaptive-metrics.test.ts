import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAdaptiveMetricVersion,
  createAdaptiveMetricVersion,
  exportAdaptiveMetric,
  fetchAdaptiveMetricByName,
  fetchMetricRecalculations,
  importAdaptiveMetric,
  recalculateAdaptiveMetric,
  retuneAdaptiveMetric,
} from "@/lib/api/adaptive-metrics";

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function errorResponse(status: number, message: string) {
  return {
    ok: false,
    status,
    json: async () => {
      throw new Error("should not be called");
    },
    text: async () => message,
  } as Response;
}

describe("adaptive-metrics", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("recalculateAdaptiveMetric", () => {
    it("posts to the recalculate endpoint with query params and auth headers", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ queued: true, jobId: "job-1" }));

      const result = await recalculateAdaptiveMetric({
        projectId: "proj-1",
        metricName: "helpfulness score",
        async: true,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/by-name/helpfulness%20score/recalculate?projectId=proj-1&async=true",
      );
      expect(init.method).toBe("POST");
      expect(init.cache).toBe("no-store");
      expect(init.headers).toEqual({
        Authorization: "Bearer local-dev",
        "x-user-id": "local-user",
        "x-user-role": "annotator",
      });
      expect(result).toEqual({ queued: true, jobId: "job-1" });
    });

    it("omits the async query param when not requested", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ queued: false }));

      await recalculateAdaptiveMetric({ projectId: "proj-1", metricName: "accuracy" });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/by-name/accuracy/recalculate?projectId=proj-1",
      );
    });

    it("throws with status and body text when the response is not ok", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(500, "boom"));

      await expect(
        recalculateAdaptiveMetric({ projectId: "proj-1", metricName: "accuracy" }),
      ).rejects.toThrow("Adaptive metric API failed (500): boom");
    });
  });

  describe("fetchMetricRecalculations", () => {
    it("returns the runs array from the payload", async () => {
      const runs = [{ id: "run-1" }];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ runs }));

      const result = await fetchMetricRecalculations({
        projectId: "proj-1",
        metricName: "accuracy",
      });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/by-name/accuracy/recalculations?projectId=proj-1",
      );
      expect(init.method).toBeUndefined();
      expect(result).toEqual(runs);
    });
  });

  describe("activateAdaptiveMetricVersion", () => {
    it("posts to the activate endpoint with admin headers", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      const version = { id: "v2" };
      mockFetch.mockResolvedValue(jsonResponse({ version }));

      const result = await activateAdaptiveMetricVersion({
        metricId: "metric-1",
        versionId: "v2",
        projectId: "proj-1",
        recalculate: true,
      });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/metric-1/versions/v2/activate?projectId=proj-1&recalculate=true",
      );
      expect(init.method).toBe("POST");
      expect(init.headers).toEqual({
        Authorization: "Bearer local-dev",
        "x-user-id": "local-user",
        "x-user-role": "admin",
      });
      expect(result).toEqual({ version });
    });
  });

  describe("retuneAdaptiveMetric", () => {
    it("posts to the retune endpoint", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ queued: true, mode: "llm" }));

      const result = await retuneAdaptiveMetric({
        projectId: "proj-1",
        metricName: "accuracy",
      });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/by-name/accuracy/retune?projectId=proj-1",
      );
      expect(init.method).toBe("POST");
      expect(result).toEqual({ queued: true, mode: "llm" });
    });
  });

  describe("exportAdaptiveMetric", () => {
    it("returns the export payload for admins", async () => {
      const exportPayload = { metricName: "accuracy", versions: [] };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ export: exportPayload }));

      const result = await exportAdaptiveMetric({
        projectId: "proj-1",
        metricName: "accuracy",
      });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/by-name/accuracy/export?projectId=proj-1",
      );
      expect(init.headers).toEqual({
        Authorization: "Bearer local-dev",
        "x-user-id": "local-user",
        "x-user-role": "admin",
      });
      expect(result).toEqual(exportPayload);
    });
  });

  describe("importAdaptiveMetric", () => {
    it("posts the export payload with a default activateLatest of false", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(
        jsonResponse({ metricId: "m1", metricName: "accuracy", importedVersionCount: 2 }),
      );
      const exportPayload = { metricName: "accuracy", versions: [] } as never;

      const result = await importAdaptiveMetric({ projectId: "proj-1", export: exportPayload });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/metrics/adaptive/import?projectId=proj-1");
      expect(init.method).toBe("POST");
      expect(init.headers).toEqual({
        Authorization: "Bearer local-dev",
        "content-type": "application/json",
        "x-user-id": "local-user",
        "x-user-role": "admin",
      });
      expect(JSON.parse(init.body as string)).toEqual({
        export: exportPayload,
        activateLatest: false,
      });
      expect(result).toEqual({ metricId: "m1", metricName: "accuracy", importedVersionCount: 2 });
    });

    it("honors an explicit activateLatest value", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({}));
      const exportPayload = { metricName: "accuracy", versions: [] } as never;

      await importAdaptiveMetric({
        projectId: "proj-1",
        export: exportPayload,
        activateLatest: true,
      });

      const [, init] = mockFetch.mock.calls[0];
      expect(JSON.parse(init.body as string).activateLatest).toBe(true);
    });
  });

  describe("fetchAdaptiveMetricByName", () => {
    it("fetches the metric by name", async () => {
      const metric = { id: "m1", name: "accuracy", activeVersion: null };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ metric }));

      const result = await fetchAdaptiveMetricByName({
        projectId: "proj-1",
        metricName: "accuracy",
      });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/metrics/adaptive/by-name/accuracy?projectId=proj-1",
      );
      expect(result).toEqual({ metric });
    });

    it("throws when the response is not ok", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(403, "forbidden"));

      await expect(
        fetchAdaptiveMetricByName({ projectId: "proj-1", metricName: "accuracy" }),
      ).rejects.toThrow("Adaptive metric API failed (403): forbidden");
    });
  });

  describe("createAdaptiveMetricVersion", () => {
    it("posts a new version with sensible defaults", async () => {
      const version = { id: "v1" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ version }));

      const result = await createAdaptiveMetricVersion({
        metricId: "metric-1",
        systemPrompt: "system",
        criteriaPrompt: "criteria",
      });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/metrics/adaptive/metric-1/versions");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body as string)).toEqual({
        systemPrompt: "system",
        criteriaPrompt: "criteria",
        fewShotExamples: [],
        configuration: undefined,
        parentVersionId: null,
        feedbackCount: 0,
      });
      expect(result).toEqual({ version });
    });

    it("passes through provided fewShotExamples and feedbackCount", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ version: {} }));
      const fewShotExamples = [
        { input: "in", output: "out", score: 1, reason: "good" },
      ];

      await createAdaptiveMetricVersion({
        metricId: "metric-1",
        systemPrompt: "system",
        criteriaPrompt: "criteria",
        fewShotExamples,
        parentVersionId: "v0",
        feedbackCount: 3,
      });

      const [, init] = mockFetch.mock.calls[0];
      const body = JSON.parse(init.body as string);
      expect(body.fewShotExamples).toEqual(fewShotExamples);
      expect(body.parentVersionId).toBe("v0");
      expect(body.feedbackCount).toBe(3);
    });
  });
});
