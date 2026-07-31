import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchExperimentWorkspace,
  fetchRepositoryExperimentDetail,
  startExperimentRun,
} from "@/lib/api/repository-experiments";
import type { RepositoryExperimentRun } from "@/types/repository-experiments";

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

function makeRun(
  overrides: Partial<RepositoryExperimentRun>,
): RepositoryExperimentRun {
  return {
    id: "run-1",
    repositoryId: "repo-1",
    experimentId: "exp-1",
    datasetId: "ds-1",
    datasetName: "dataset",
    status: "completed",
    primaryMetric: { name: "accuracy", direction: "higher_is_better" },
    metrics: ["accuracy"],
    variants: [],
    model: null,
    comparison: null,
    execution: { repetitions: 1, caseConcurrency: 1 },
    createdAt: "2024-01-01T00:00:00Z",
    startedAt: null,
    completedAt: null,
    errorMessage: null,
    ...overrides,
  };
}

describe("repository-experiments", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchExperimentWorkspace", () => {
    it("fetches experiments and runs in parallel, filters runs by repositoryId, and sorts newest-first", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      const repository = { id: "repo-1", name: "My Repo" };
      const experiments = [
        {
          id: "exp-1",
          name: "Experiment 1",
          datasetName: "ds",
          baselineVariantId: "v1",
          primaryMetric: { name: "accuracy", direction: "higher_is_better" as const },
          filePath: "exp.yaml",
        },
      ];
      const olderRun = makeRun({
        id: "run-old",
        repositoryId: "repo-1",
        createdAt: "2024-01-01T00:00:00Z",
      });
      const newerRun = makeRun({
        id: "run-new",
        repositoryId: "repo-1",
        createdAt: "2024-06-01T00:00:00Z",
      });
      const otherRepoRun = makeRun({
        id: "run-other",
        repositoryId: "repo-2",
        createdAt: "2024-12-01T00:00:00Z",
      });

      const mockFetch = vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/experiment-runs")) {
          return jsonResponse({ runs: [olderRun, newerRun, otherRepoRun] });
        }
        return jsonResponse({ repository, experiments });
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchExperimentWorkspace("repo-1");

      expect(result.error).toBeNull();
      expect(result.repository).toEqual(repository);
      expect(result.experiments).toEqual(experiments);
      expect(result.runs.map((run) => run.id)).toEqual(["run-new", "run-old"]);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      const experimentsCallUrl = String(mockFetch.mock.calls[0][0]);
      expect(experimentsCallUrl).toBe(
        "https://api.example.com/repositories/repo-1/experiments",
      );
      const runsCallUrl = String(mockFetch.mock.calls[1][0]);
      expect(runsCallUrl).toBe(
        "https://api.example.com/repositories/experiment-runs",
      );
    });

    it("returns an error result with empty defaults when a request fails", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("not found", { ok: false, status: 404 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchExperimentWorkspace("repo-1");

      expect(result).toEqual({
        repository: null,
        experiments: [],
        runs: [],
        error:
          "Repository experiments request failed (404): not found",
      });
    });
  });

  describe("fetchRepositoryExperimentDetail", () => {
    it("GETs the experiment detail endpoint with both ids URL-encoded", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const experiment = {
        id: "exp 1",
        name: "Experiment",
        datasetName: "ds",
        metrics: ["accuracy"],
        variants: [],
      };
      const mockFetch = vi.fn(async () => jsonResponse({ experiment }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchRepositoryExperimentDetail("repo 1", "exp 1");

      expect(result).toEqual({ experiment });
      const [url, options] = mockFetch.mock.calls[0];
      expect(String(url)).toBe(
        "http://localhost:4097/repositories/repo%201/experiments/exp%201",
      );
      expect(options).toMatchObject({ cache: "no-store" });
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("boom", { ok: false, status: 500 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        fetchRepositoryExperimentDetail("repo-1", "exp-1"),
      ).rejects.toThrow(
        "Repository experiments request failed (500): boom",
      );
    });
  });

  describe("startExperimentRun", () => {
    it("POSTs the input as JSON to the runs endpoint with auth + content-type headers", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      vi.stubEnv("NEXT_PUBLIC_DASHBOARD_API_KEY", "my-key");
      const run = makeRun({});
      const mockFetch = vi.fn(async () => jsonResponse({ run }));
      vi.stubGlobal("fetch", mockFetch);

      const input = { before: "main", after: "feature", model: "gpt-4" };
      const result = await startExperimentRun("repo-1", "exp-1", input);

      expect(result).toEqual({ run });
      const [url, options] = mockFetch.mock.calls[0];
      expect(String(url)).toBe(
        "https://api.example.com/repositories/repo-1/experiments/exp-1/runs",
      );
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify(input),
        headers: {
          Authorization: "Bearer my-key",
          "Content-Type": "application/json",
        },
      });
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("invalid ref", { ok: false, status: 400 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        startExperimentRun("repo-1", "exp-1", {}),
      ).rejects.toThrow("Failed to start comparison (400): invalid ref");
    });
  });
});
