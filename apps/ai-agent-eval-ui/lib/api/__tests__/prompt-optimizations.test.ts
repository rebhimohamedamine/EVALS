import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchPromptOptimizationReport,
  fetchPromptOptimizationReports,
  fetchPromptOptimizationsWorkspace,
} from "@/lib/api/prompt-optimizations";
import type {
  PromptOptimizationReport,
  PromptOptimizationReportSummary,
} from "@/types/prompt-optimizations";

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

const summaryA: PromptOptimizationReportSummary = {
  id: "report-1",
  projectId: "proj-1",
  label: "Report 1",
  algorithm: "genetic",
  bestId: "cand-1",
  goldenCount: 10,
  baselineScore: 0.5,
  bestScore: 0.8,
  createdAt: "2024-02-01T00:00:00Z",
};

const summaryB: PromptOptimizationReportSummary = {
  ...summaryA,
  id: "report-2",
  label: "Report 2",
  createdAt: "2024-01-01T00:00:00Z",
};

const fullReport: PromptOptimizationReport = {
  ...summaryA,
  optimizationId: "opt-1",
  acceptedIterations: [],
  parents: {},
  scores: {},
  prompts: {},
};

describe("prompt-optimizations", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchPromptOptimizationReports", () => {
    it("requests the evaluation base path with a projectId query when provided", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      const mockFetch = vi.fn(async () =>
        jsonResponse({ reports: [summaryA, summaryB] }),
      );
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchPromptOptimizationReports("proj-1");

      expect(result).toEqual([summaryA, summaryB]);
      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.origin).toBe("https://api.example.com");
      expect(parsed.pathname).toBe("/evaluation/prompt-optimizations");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(options).toMatchObject({ cache: "no-store" });
    });

    it("omits the query string entirely when no projectId is given", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ reports: [] }));
      vi.stubGlobal("fetch", mockFetch);

      await fetchPromptOptimizationReports();

      const [url] = mockFetch.mock.calls[0];
      expect(String(url)).toBe(
        "http://localhost:4097/evaluation/prompt-optimizations",
      );
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("boom", { ok: false, status: 500 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(fetchPromptOptimizationReports()).rejects.toThrow(
        "Prompt optimizations request failed (500): boom",
      );
    });
  });

  describe("fetchPromptOptimizationReport", () => {
    it("requests the report detail endpoint with the id URL-encoded", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ report: fullReport }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchPromptOptimizationReport("report 1/x");

      expect(result).toEqual(fullReport);
      const [url] = mockFetch.mock.calls[0];
      expect(String(url)).toBe(
        "http://localhost:4097/evaluation/prompt-optimizations/report%201%2Fx",
      );
    });
  });

  describe("fetchPromptOptimizationsWorkspace", () => {
    it("returns an empty selection with no error when there are no reports", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ reports: [] }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchPromptOptimizationsWorkspace("proj-1");

      expect(result).toEqual({ reports: [], selected: null, error: null });
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("fetches the detail of the most recent (first) report when reports exist", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ reports: [summaryA, summaryB] }))
        .mockResolvedValueOnce(jsonResponse({ report: fullReport }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchPromptOptimizationsWorkspace("proj-1");

      expect(result).toEqual({
        reports: [summaryA, summaryB],
        selected: fullReport,
        error: null,
      });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      const [detailUrl] = mockFetch.mock.calls[1];
      expect(String(detailUrl)).toBe(
        `http://localhost:4097/evaluation/prompt-optimizations/${summaryA.id}`,
      );
    });

    it("catches a thrown Error and surfaces its message", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("db down", { ok: false, status: 503 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchPromptOptimizationsWorkspace();

      expect(result).toEqual({
        reports: [],
        selected: null,
        error: "Prompt optimizations request failed (503): db down",
      });
    });

    it("falls back to a generic message when a non-Error value is thrown", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => {
        throw "boom";
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchPromptOptimizationsWorkspace();

      expect(result).toEqual({
        reports: [],
        selected: null,
        error: "Unable to load prompt optimization reports.",
      });
    });
  });
});
