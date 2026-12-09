import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compareVersions,
  computeObservabilityMetrics,
  createEvalDataset,
  createLLMMetricRun,
  deleteLLMJudgeIntegration,
  fetchConversationDatasetWithExamples,
  fetchEvalBenchmarks,
  fetchEvalDatasetWithExamples,
  fetchEvalDatasets,
  fetchEvalPipeline,
  fetchObservabilityMetricResults,
  importEvalBenchmark,
  isBenchmarkDataset,
  isBirdBenchmarkDataset,
  runEvalPipeline,
  runEvalPipelineStream,
  saveLLMJudgeIntegration,
  testEvalConnector,
  type RunEvalPipelineStreamEvent,
} from "@/lib/api/evaluation";
import type { EvalDataset } from "@/types/evaluation";
import type { RunEvalPipelineResult } from "@/types/nocode-pipeline";

function jsonResponse(
  body: unknown,
  init: { ok?: boolean; status?: number; contentType?: string } = {},
) {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type"
          ? (init.contentType ?? "application/json")
          : null,
    },
    json: vi.fn(async () => body),
    text: vi.fn(async () =>
      typeof body === "string" ? body : JSON.stringify(body),
    ),
  } as unknown as Response;
}

function makeStreamResponse(
  chunks: string[],
  init: {
    ok?: boolean;
    status?: number;
    noBody?: boolean;
    contentType?: string;
  } = {},
) {
  const encoder = new TextEncoder();
  let index = 0;
  const reader = {
    read: vi.fn(async () => {
      if (index < chunks.length) {
        const value = encoder.encode(chunks[index]);
        index += 1;
        return { done: false, value };
      }
      return { done: true, value: undefined };
    }),
  };

  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === "content-type"
          ? (init.contentType ?? "application/x-ndjson")
          : null,
    },
    body: init.noBody ? null : { getReader: () => reader },
    text: vi.fn(async () => chunks.join("")),
  } as unknown as Response;
}

function baseDataset(overrides: Partial<EvalDataset> = {}): EvalDataset {
  return {
    id: "ds-1",
    projectId: "proj-1",
    name: "My Dataset",
    description: "A dataset",
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("evaluation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("isBirdBenchmarkDataset", () => {
    it("matches when 'bird' appears in the name (case-insensitive)", () => {
      expect(isBirdBenchmarkDataset(baseDataset({ name: "BIRD-sql" }))).toBe(
        true,
      );
    });

    it("matches when 'bird' appears in the description", () => {
      expect(
        isBirdBenchmarkDataset(
          baseDataset({ name: "dataset-1", description: "the Bird benchmark" }),
        ),
      ).toBe(true);
    });

    it("does not match when neither name nor description mentions bird", () => {
      expect(
        isBirdBenchmarkDataset(
          baseDataset({ name: "spider", description: "sql benchmark" }),
        ),
      ).toBe(false);
    });
  });

  describe("isBenchmarkDataset", () => {
    it("matches when sourceType is 'benchmark'", () => {
      expect(isBenchmarkDataset(baseDataset({ sourceType: "benchmark" }))).toBe(
        true,
      );
    });

    it("matches when sourceMetadata.benchmarkId is a string", () => {
      expect(
        isBenchmarkDataset(
          baseDataset({ sourceMetadata: { benchmarkId: "bird-sql" } }),
        ),
      ).toBe(true);
    });

    it("matches when the name is prefixed with benchmark- or benchmark_", () => {
      expect(isBenchmarkDataset(baseDataset({ name: "benchmark-foo" }))).toBe(
        true,
      );
      expect(isBenchmarkDataset(baseDataset({ name: "benchmark_foo" }))).toBe(
        true,
      );
    });

    it("delegates to isBirdBenchmarkDataset as a final fallback", () => {
      expect(
        isBenchmarkDataset(baseDataset({ name: "bird-mini-dev" })),
      ).toBe(true);
    });

    it("returns false for a plain manual dataset", () => {
      expect(
        isBenchmarkDataset(
          baseDataset({ sourceType: "manual", name: "my-dataset" }),
        ),
      ).toBe(false);
    });
  });

  describe("fetchEvalDatasets", () => {
    it("GETs /evaluation/datasets with a projectId query when provided", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "https://api.example.com");
      const datasets = [baseDataset()];
      const mockFetch = vi.fn(async () => jsonResponse({ datasets }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchEvalDatasets("proj-1");

      expect(result).toEqual(datasets);
      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/evaluation/datasets");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(options).toMatchObject({
        cache: "no-store",
        credentials: "include",
      });
    });

    it("omits the projectId query param when not provided", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ datasets: [] }));
      vi.stubGlobal("fetch", mockFetch);

      await fetchEvalDatasets();

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.searchParams.has("projectId")).toBe(false);
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("boom", { ok: false, status: 500 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(fetchEvalDatasets()).rejects.toThrow(
        "Evaluation API request failed (500): boom",
      );
    });
  });

  describe("saveLLMJudgeIntegration", () => {
    const input = {
      projectId: "proj-1",
      name: "OpenAI",
      provider: "openai" as const,
      config: { model: "gpt-4" },
    };

    it("POSTs to the collection endpoint when no id is given", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ id: "int-1" }));
      vi.stubGlobal("fetch", mockFetch);

      await saveLLMJudgeIntegration(input);

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/llm-judge/integrations");
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify(input),
        headers: { "Content-Type": "application/json" },
      });
    });

    it("PATCHes the item endpoint (id URL-encoded) when an id is given", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ id: "int 1" }));
      vi.stubGlobal("fetch", mockFetch);

      await saveLLMJudgeIntegration(input, "int 1");

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/evaluation/llm-judge/integrations/int%201",
      );
      expect(options).toMatchObject({ method: "PATCH" });
    });
  });

  describe("deleteLLMJudgeIntegration", () => {
    it("DELETEs the item endpoint and returns the deleted flag", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ deleted: true }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await deleteLLMJudgeIntegration("int-1");

      expect(result).toEqual({ deleted: true });
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/evaluation/llm-judge/integrations/int-1",
      );
      expect(options).toMatchObject({ method: "DELETE", body: "{}" });
    });
  });

  describe("estimateLLMMetricRun / createLLMMetricRun", () => {
    const input = {
      projectId: "proj-1",
      level: "trace" as const,
      metrics: ["correctness"],
      items: [{ id: "item-1" }],
    };

    it("createLLMMetricRun POSTs to the metric-runs endpoint", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const run = {
        id: "run-1",
        projectId: "proj-1",
        integrationId: "int-1",
        provider: "openai" as const,
        model: "gpt-4",
        level: "trace" as const,
        metrics: ["correctness"],
        status: "queued" as const,
        totalItems: 1,
        completedItems: 0,
        failedItems: 0,
        estimatedCostUsd: 0.01,
        actualCostUsd: 0,
        items: [],
      };
      const mockFetch = vi.fn(async () => jsonResponse(run));
      vi.stubGlobal("fetch", mockFetch);

      const createInput = { ...input, estimateId: "est-1" };
      const result = await createLLMMetricRun(createInput);

      expect(result).toEqual(run);
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/llm-judge/metric-runs");
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify(createInput),
      });
    });
  });

  describe("fetchEvalDatasetWithExamples", () => {
    it("normalizes examples, applying goldenOutput/groundTruth fallbacks in both directions", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const dataset = baseDataset();
      const examples = [
        // only groundTruth present -> goldenOutput falls back to it
        {
          id: "ex-1",
          datasetId: "ds-1",
          input: "q1",
          groundTruth: "answer-1",
          createdAt: "2024-01-01T00:00:00Z",
        },
        // only goldenOutput present -> groundTruth (on the normalized object) falls back to it
        {
          id: "ex-2",
          datasetId: "ds-1",
          input: "q2",
          goldenOutput: "answer-2",
          context: "ctx-2",
          createdAt: "2024-01-02T00:00:00Z",
        },
        // neither present -> both default to ""
        {
          id: "ex-3",
          datasetId: "ds-1",
          input: "q3",
          createdAt: "2024-01-03T00:00:00Z",
        },
        // not a record at all -> filtered out entirely
        "not-a-record",
      ];
      const mockFetch = vi.fn(async () => jsonResponse({ dataset, examples }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchEvalDatasetWithExamples("ds-1");

      expect(result.dataset).toEqual(dataset);
      expect(result.examples).toHaveLength(3);

      expect(result.examples[0]).toMatchObject({
        id: "ex-1",
        goldenOutput: "answer-1",
        groundTruth: "answer-1",
        context: null,
        output: null,
        metadata: {},
      });
      expect(result.examples[1]).toMatchObject({
        id: "ex-2",
        goldenOutput: "answer-2",
        groundTruth: "answer-2",
        context: "ctx-2",
      });
      expect(result.examples[2]).toMatchObject({
        id: "ex-3",
        goldenOutput: "",
        groundTruth: "",
      });
    });

    it("preserves a non-null output value and passes through non-empty metadata", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const dataset = baseDataset();
      const examples = [
        {
          id: "ex-1",
          datasetId: "ds-1",
          versionId: "v-1",
          input: "q1",
          output: { rows: [1, 2, 3] },
          goldenOutput: "answer",
          metadata: { source: "manual" },
          createdAt: "2024-01-01T00:00:00Z",
        },
      ];
      const mockFetch = vi.fn(async () => jsonResponse({ dataset, examples }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchEvalDatasetWithExamples("ds-1");

      expect(result.examples[0]).toMatchObject({
        versionId: "v-1",
        output: { rows: [1, 2, 3] },
        metadata: { source: "manual" },
      });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/datasets/ds-1");
    });
  });

  describe("fetchConversationDatasetWithExamples", () => {
    it("drops examples without a turns array and filters out invalid turns within a valid example", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const dataset = {
        id: "conv-ds-1",
        projectId: "proj-1",
        name: "Conversations",
        description: "desc",
        createdAt: "2024-01-01T00:00:00Z",
        updatedAt: "2024-01-01T00:00:00Z",
      };
      const examples = [
        {
          id: "conv-1",
          datasetId: "conv-ds-1",
          turns: [
            { input: "hi", groundTruth: "hello" },
            // fallback field names
            { userMessage: "how are you", goldenResponse: "good" },
            // invalid turn (not a record) is skipped, not fatal to the example
            "not-a-turn",
          ],
          createdAt: "2024-01-01T00:00:00Z",
        },
        // missing turns array entirely -> whole example dropped
        { id: "conv-2", datasetId: "conv-ds-1", createdAt: "2024-01-02T00:00:00Z" },
        // not a record at all -> dropped
        42,
      ];
      const mockFetch = vi.fn(async () => jsonResponse({ dataset, examples }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchConversationDatasetWithExamples("conv-ds-1");

      expect(result.dataset).toEqual(dataset);
      expect(result.examples).toHaveLength(1);
      expect(result.examples[0].turns).toEqual([
        { input: "hi", groundTruth: "hello", output: null, metadata: {} },
        { input: "how are you", groundTruth: "good", output: null, metadata: {} },
      ]);

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/evaluation/conversations/datasets/conv-ds-1",
      );
    });
  });

  describe("compareVersions", () => {
    it("passes a datasetName/versionA/versionB comparison as query params", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          dataset: { id: "ds-1", name: "ds" },
          versionA: {},
          versionB: {},
          summary: {},
          operational: {},
          diagnostics: {},
          cases: [],
        }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await compareVersions({
        datasetName: "ds",
        versionA: "1",
        versionB: "2",
      });

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/evaluation/runs/compare");
      expect(parsed.searchParams.get("datasetName")).toBe("ds");
      expect(parsed.searchParams.get("versionA")).toBe("1");
      expect(parsed.searchParams.get("versionB")).toBe("2");
    });

    it("passes a runIdA/runIdB comparison as query params", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          dataset: { id: "ds-1", name: "ds" },
          versionA: {},
          versionB: {},
          summary: {},
          operational: {},
          diagnostics: {},
          cases: [],
        }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await compareVersions({ runIdA: "run-a", runIdB: "run-b" });

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.searchParams.get("runIdA")).toBe("run-a");
      expect(parsed.searchParams.get("runIdB")).toBe("run-b");
    });
  });

  describe("createEvalDataset / addExamplesToDataset / createDatasetFromTraces", () => {
    it("createEvalDataset POSTs to /datasets", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const dataset = baseDataset();
      const mockFetch = vi.fn(async () => jsonResponse(dataset));
      vi.stubGlobal("fetch", mockFetch);

      const input = { projectId: "proj-1", name: "New dataset" };
      const result = await createEvalDataset(input);

      expect(result).toEqual(dataset);
      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/datasets");
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify(input),
      });
    });
  });

  describe("evaluateTraces / computeObservabilityMetrics / fetchObservabilityMetricResults", () => {
    it("computeObservabilityMetrics POSTs the level-specific payload", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ results: [] }));
      vi.stubGlobal("fetch", mockFetch);

      const input = {
        projectId: "proj-1",
        level: "trace" as const,
        metrics: ["latency"],
        items: [{ id: "item-1" }],
      };
      await computeObservabilityMetrics(input);

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/evaluation/compute-observability-metrics",
      );
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify(input),
      });
    });

    it("fetchObservabilityMetricResults GETs with projectId and level query params", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () => jsonResponse({ results: [] }));
      vi.stubGlobal("fetch", mockFetch);

      await fetchObservabilityMetricResults("proj-1", "session");

      const [url] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/evaluation/observability-metrics");
      expect(parsed.searchParams.get("projectId")).toBe("proj-1");
      expect(parsed.searchParams.get("level")).toBe("session");
    });
  });

  describe("connector CRUD", () => {
    it("testEvalConnector POSTs to /connectors/:id/test", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse({
          output: "ok",
          latencyMs: 10,
          request: { url: "u", method: "POST", headers: {}, body: {} },
          response: { status: 200, ok: true, body: {} },
        }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await testEvalConnector("conn-1", { input: "hi" });

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/evaluation/connectors/conn-1/test",
      );
      expect(options).toMatchObject({ method: "POST" });
    });
  });

  describe("pipeline CRUD", () => {
    it("fetchEvalPipeline GETs /pipelines/:id and returns pipeline + runs", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const payload = { pipeline: { id: "pipe-1" }, runs: [] };
      const mockFetch = vi.fn(async () => jsonResponse(payload));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchEvalPipeline("pipe-1");

      expect(result).toEqual(payload);
      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/evaluation/pipelines/pipe-1");
    });
  });

  describe("runEvalPipeline", () => {
    it("POSTs to /pipelines/:id/run (no stream query) and forwards the abort signal", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const result: RunEvalPipelineResult = {
        pipelineId: "pipe-1",
        run: {
          id: "run-1",
          datasetId: "ds-1",
          agentVersion: "v1",
          agentUrl: "http://agent",
          status: "completed",
          createdAt: "2024-01-01T00:00:00Z",
        },
        execution: {
          runId: "run-1",
          total: 1,
          passed: 1,
          failed: 0,
          avgScore: 1,
          results: [],
        },
      };
      const mockFetch = vi.fn(async () => jsonResponse(result));
      vi.stubGlobal("fetch", mockFetch);

      const controller = new AbortController();
      const returned = await runEvalPipeline(
        "pipe-1",
        { datasetId: "ds-1" },
        { signal: controller.signal },
      );

      expect(returned).toEqual(result);
      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/evaluation/pipelines/pipe-1/run");
      expect(parsed.searchParams.has("stream")).toBe(false);
      expect(options).toMatchObject({
        method: "POST",
        signal: controller.signal,
      });
    });

    it("throws with the status and body text when the response is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("bad dataset", { ok: false, status: 400 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        runEvalPipeline("pipe-1", { datasetId: "ds-1" }),
      ).rejects.toThrow("Evaluation API request failed (400): bad dataset");
    });
  });

  describe("fetchEvalBenchmarks / importEvalBenchmark (datasource endpoints)", () => {
    it("fetchEvalBenchmarks GETs /datasource/benchmark and unwraps benchmarks", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const benchmarks = [
        {
          id: "bird",
          name: "BIRD",
          dataset: "bird",
          defaultSplit: "dev",
          tasks: ["sql"],
          difficulty: ["easy"],
        },
      ];
      const mockFetch = vi.fn(async () => jsonResponse({ benchmarks }));
      vi.stubGlobal("fetch", mockFetch);

      const result = await fetchEvalBenchmarks();

      expect(result).toEqual(benchmarks);
      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/datasource/benchmark");
    });

    it("importEvalBenchmark POSTs to /datasource/benchmark/:id", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse({ dataset: baseDataset(), imported: 5, sourceMetadata: {} }),
      );
      vi.stubGlobal("fetch", mockFetch);

      const input = { projectId: "proj-1", limit: 5 };
      await importEvalBenchmark("bird sql", input);

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/datasource/benchmark/bird%20sql",
      );
      expect(options).toMatchObject({
        method: "POST",
        body: JSON.stringify(input),
      });
    });

    it("importEvalBenchmark consumes NDJSON progress streams", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const payload = {
        dataset: baseDataset({ id: "ds-bird" }),
        imported: 12,
        sourceMetadata: { benchmarkId: "bird-dev" },
      };
      const progress = {
        type: "progress",
        event: {
          benchmark: "bird-dev",
          label: "loading",
          percent: 40,
          current: 4,
          total: 10,
        },
      };
      const mockFetch = vi.fn(async () =>
        makeStreamResponse(
          [
            `${JSON.stringify(progress)}\n`,
            `${JSON.stringify({ type: "result", ok: true, data: payload })}\n`,
          ],
          { status: 201, contentType: "application/x-ndjson" },
        ),
      );
      vi.stubGlobal("fetch", mockFetch);

      const events: Array<{ label?: string; percent?: number }> = [];
      const result = await importEvalBenchmark(
        "bird-dev",
        { projectId: "proj-1" },
        (event) => events.push(event),
      );

      expect(result).toEqual(payload);
      expect(events).toEqual([
        {
          benchmark: "bird-dev",
          label: "loading",
          percent: 40,
          current: 4,
          total: 10,
        },
      ]);
    });

    it("importEvalBenchmark surfaces NDJSON result errors", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        makeStreamResponse(
          [
            `${JSON.stringify({ type: "result", ok: false, error: "HF timeout" })}\n`,
          ],
          { status: 201, contentType: "application/x-ndjson" },
        ),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        importEvalBenchmark("bird-dev", { projectId: "proj-1" }),
      ).rejects.toThrow("HF timeout");
    });

    it("throws with the status and body text when a datasource request is not ok", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        jsonResponse("unavailable", { ok: false, status: 503 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(fetchEvalBenchmarks()).rejects.toThrow(
        "Datasource API request failed (503): unavailable",
      );
    });
  });

  describe("runEvalPipelineStream", () => {
    const resultPayload: RunEvalPipelineResult = {
      pipelineId: "pipe-1",
      run: {
        id: "run-1",
        datasetId: "ds-1",
        agentVersion: "v1",
        agentUrl: "http://agent",
        status: "completed",
        createdAt: "2024-01-01T00:00:00Z",
      },
      execution: {
        runId: "run-1",
        total: 1,
        passed: 1,
        failed: 0,
        avgScore: 1,
        results: [],
      },
    };

    it("parses NDJSON events split across chunk boundaries, invokes onEvent per line, and resolves with the final result", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const heartbeatLine = JSON.stringify({
        type: "heartbeat",
        at: "2024-01-01T00:00:00Z",
      });
      const nodeLine = JSON.stringify({
        type: "node",
        nodeId: "n1",
        status: "success",
      });
      const resultLine = JSON.stringify({ type: "result", result: resultPayload });
      const fullText = `${heartbeatLine}\n${nodeLine}\n${resultLine}\n`;

      // Split mid-way through the node line to exercise the buffer-joining logic.
      const splitIndex = heartbeatLine.length + 1 + 5;
      const mockFetch = vi.fn(async () =>
        makeStreamResponse([fullText.slice(0, splitIndex), fullText.slice(splitIndex)]),
      );
      vi.stubGlobal("fetch", mockFetch);

      const events: RunEvalPipelineStreamEvent[] = [];
      const returned = await runEvalPipelineStream(
        "pipe-1",
        { datasetId: "ds-1" },
        (event) => events.push(event),
      );

      expect(returned).toEqual(resultPayload);
      expect(events).toEqual([
        { type: "heartbeat", at: "2024-01-01T00:00:00Z" },
        { type: "node", nodeId: "n1", status: "success" },
        { type: "result", result: resultPayload },
      ]);

      const [url, options] = mockFetch.mock.calls[0];
      const parsed = new URL(url as string);
      expect(parsed.pathname).toBe("/evaluation/pipelines/pipe-1/run");
      expect(parsed.searchParams.get("stream")).toBe("1");
      expect(options).toMatchObject({ method: "POST" });
    });

    it("parses a trailing line with no terminating newline via the post-loop buffer flush", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const resultLine = JSON.stringify({ type: "result", result: resultPayload });
      // No trailing newline: the final line stays in `buffer` until after the loop.
      const fullText = resultLine;
      const mockFetch = vi.fn(async () => makeStreamResponse([fullText]));
      vi.stubGlobal("fetch", mockFetch);

      const events: RunEvalPipelineStreamEvent[] = [];
      const returned = await runEvalPipelineStream(
        "pipe-1",
        { datasetId: "ds-1" },
        (event) => events.push(event),
      );

      expect(returned).toEqual(resultPayload);
      expect(events).toEqual([{ type: "result", result: resultPayload }]);
    });

    it("throws the error message carried by an 'error' event", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const heartbeatLine = JSON.stringify({ type: "heartbeat", at: "t1" });
      const errorLine = JSON.stringify({ type: "error", error: "agent crashed" });
      const fullText = `${heartbeatLine}\n${errorLine}\n`;
      const mockFetch = vi.fn(async () => makeStreamResponse([fullText]));
      vi.stubGlobal("fetch", mockFetch);

      const events: RunEvalPipelineStreamEvent[] = [];
      await expect(
        runEvalPipelineStream("pipe-1", { datasetId: "ds-1" }, (event) =>
          events.push(event),
        ),
      ).rejects.toThrow("agent crashed");
      // onEvent is invoked for the error event itself before the throw.
      expect(events).toEqual([
        { type: "heartbeat", at: "t1" },
        { type: "error", error: "agent crashed" },
      ]);
    });

    it("throws when the stream ends without ever emitting a result event", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const heartbeatLine = JSON.stringify({ type: "heartbeat", at: "t1" });
      const mockFetch = vi.fn(async () =>
        makeStreamResponse([`${heartbeatLine}\n`]),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        runEvalPipelineStream("pipe-1", { datasetId: "ds-1" }, () => {}),
      ).rejects.toThrow("Workflow stream ended without a result.");
    });

    it("throws with the status and body text when the response is not ok or has no body", async () => {
      vi.stubEnv("NEXT_PUBLIC_EVALS_API_BASE_URL", "");
      const mockFetch = vi.fn(async () =>
        makeStreamResponse([], { ok: false, status: 500 }),
      );
      vi.stubGlobal("fetch", mockFetch);

      await expect(
        runEvalPipelineStream("pipe-1", { datasetId: "ds-1" }, () => {}),
      ).rejects.toThrow("Evaluation API request failed (500):");
    });
  });
});
