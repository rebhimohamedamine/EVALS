import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRedTeamRun,
  fetchRedTeamRuns,
  fetchRedTeamTaxonomy,
} from "@/lib/api/red-team-runs";
import type {
  CreateRedTeamRunInput,
  DashboardRun,
  RedTeamTaxonomy,
} from "@/types/red-team-dashboard";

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

const sampleRun: DashboardRun = {
  id: "run-1",
  projectId: "proj-1",
  label: "Run 1",
  startedAt: "2024-01-01T00:00:00Z",
  status: "completed",
  progress: "10/10",
  attackTechnique: "crescendo",
  maxTurnBudget: 5,
  targetModel: "gpt-4",
  scenarios: [],
};

const sampleTaxonomy: RedTeamTaxonomy = {
  vulnerabilities: [],
  attackMethods: [],
};

describe("red-team-runs", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchRedTeamRuns", () => {
    it("GETs the runs endpoint with a projectId query and auth headers", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      const mockFetch = vi.fn(async () => jsonResponse({ runs: [sampleRun] }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchRedTeamRuns("proj-1");

      expect(result).toEqual({ runs: [sampleRun] });
      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.origin).toBe("https://api.example.com");
      expect(parsed.pathname).toBe("/evaluation/red-team/runs");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(options).toMatchObject({
        cache: "no-store",
        credentials: "include",
      });
    });

    it("throws with the status when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("", { ok: false, status: 500 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(fetchRedTeamRuns("proj-1")).rejects.toThrow(
        "Failed to load red team runs (500)",
      );
    });

    it("forwards the session cookie header on server-side loads", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ runs: [] }));
      vi.stubGlobal("fetch", mockFetch);

      await fetchRedTeamRuns("proj-1", { cookie: "qwery_session=abc" });

      const [, options] = mockFetch.mock.calls[0] ?? [];
      expect(options).toMatchObject({
        headers: { cookie: "qwery_session=abc" },
      });
    });
  });

  describe("fetchRedTeamTaxonomy", () => {
    it("GETs the taxonomy endpoint with auth headers", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse(sampleTaxonomy));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchRedTeamTaxonomy();

      expect(result).toEqual(sampleTaxonomy);
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/red-team/taxonomy");
      expect(options).toMatchObject({ cache: "no-store" });
    });

    it("throws with the status when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("", { ok: false, status: 503 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(fetchRedTeamTaxonomy()).rejects.toThrow(
        "Failed to load red team taxonomy (503)",
      );
    });
  });

  describe("createRedTeamRun", () => {
    const input: CreateRedTeamRunInput = {
      projectId: "proj-1",
      targetModel: "gpt-4",
      label: "New run",
    };

    it("POSTs the input as JSON with auth + content-type headers and returns the created run", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse(sampleRun));
      vi.stubGlobal("fetch", mockFetch);

      const result = await createRedTeamRun(input);

      expect(result).toEqual(sampleRun);
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/red-team/runs");
      expect(options).toMatchObject({
        method: "POST",
        credentials: "include",
        body: JSON.stringify(input),
        headers: {
          "Content-Type": "application/json",
        },
      });
    });

    it("uses the error message from the response body when present", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => ({
        ok: false,
        status: 400,
        json: vi.fn(async () => ({ error: "targetModel is required" })),
      }));
      vi.stubGlobal("fetch", mockFetch);

      await expect(createRedTeamRun(input)).rejects.toThrow(
        "targetModel is required",
      );
    });

    it("falls back to a generic message when the error body cannot be parsed as JSON", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => ({
        ok: false,
        status: 500,
        json: vi.fn(async () => {
          throw new Error("invalid json");
        }),
      }));
      vi.stubGlobal("fetch", mockFetch);

      await expect(createRedTeamRun(input)).rejects.toThrow(
        "Failed to create red team run (500)",
      );
    });

    it("falls back to a generic message when the error body has no error field", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => ({
        ok: false,
        status: 422,
        json: vi.fn(async () => ({ message: "unrelated field" })),
      }));
      vi.stubGlobal("fetch", mockFetch);

      await expect(createRedTeamRun(input)).rejects.toThrow(
        "Failed to create red team run (422)",
      );
    });
  });
});
