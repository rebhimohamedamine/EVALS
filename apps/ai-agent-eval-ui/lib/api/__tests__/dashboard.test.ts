import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildExperimentSummariesFromTraces,
  buildObservabilityStreams,
  buildTraceDatasetStats,
  createDashboardProject,
  fetchAllDashboardProjectSpans,
  fetchAllProjectObservabilityTraces,
  fetchDashboardMetricDetail,
  fetchDashboardMetrics,
  fetchDashboardProjectSpans,
  fetchDashboardProjects,
  fetchDashboardTraceDetail,
  fetchDashboardTraces,
  fetchHomeProjects,
  fetchProjectObservabilityTraces,
  fetchTraceDetailsAndMetricsForTraces,
  filterTracesByStream,
  findTraceById,
  getProjectNameFromId,
  updateDashboardProjectBookmark,
} from "@/lib/api/dashboard";
import type {
  DashboardProjectItem,
  DashboardTraceDetail,
  DashboardTraceListItem,
  ObservabilityTrace,
} from "@/types/observability";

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
    text: async () => message,
  } as Response;
}

function makeTrace(overrides: Partial<DashboardTraceListItem> = {}): DashboardTraceListItem {
  return {
    traceId: "trace-1",
    conversationId: "conv-1",
    conversationSlug: "conv-1",
    startTime: "2026-01-01T00:00:00.000Z",
    inputValue: "hello there",
    outputValue: "hi",
    model: "gpt-4o",
    spanCount: 2,
    durationMs: 120,
    status: "ok",
    tokens: { total: 100 },
    toolCalls: [],
    ...overrides,
  };
}

function makeObservabilityTrace(
  overrides: Partial<ObservabilityTrace> = {},
): ObservabilityTrace {
  return {
    traceId: "trace-1",
    streamId: "conv-1",
    sessionId: "conv-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    input: { role: "user", prompt: "hi", context: "" },
    output: "hi there",
    agentDecision: true,
    toolErrorRate: 0,
    toolSelectionQuality: true,
    spanCount: 2,
    durationMs: 120,
    model: "gpt-4o",
    status: "ok",
    totalTokens: 100,
    promptTokens: 0,
    completionTokens: 0,
    costUsd: null,
    toolCalls: [],
    ...overrides,
  };
}

describe("dashboard", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe("fetchDashboardProjects", () => {
    it("fetches projects with default limit and lookback", async () => {
      const projects: DashboardProjectItem[] = [
        { projectId: "proj-1", name: "Proj 1", traceCount: 5, experimentCount: 0, owner: null, lastActive: null, bookmarked: false },
      ];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ projects }));

      const result = await fetchDashboardProjects();

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/projects?limit=2000&lookback=30d");
      expect(init.cache).toBe("no-store");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({});
      expect(result).toEqual(projects);
    });

    it("honors a custom limit and lookback", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ projects: [] }));

      await fetchDashboardProjects({ limit: 10, lookback: "7d" });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/projects?limit=10&lookback=7d");
    });

    it("throws with the response status and body on failure", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(500, "down"));

      await expect(fetchDashboardProjects()).rejects.toThrow(
        "Dashboard API request failed (500): down",
      );
    });
  });

  describe("createDashboardProject", () => {
    it("posts the project input with JSON content type", async () => {
      const saved = { projectId: "proj-1", name: "Proj 1", bookmarked: false, updatedAt: "now" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(saved));

      const result = await createDashboardProject({ name: "Proj 1" });

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/projects");
      expect(init.method).toBe("POST");
      expect(init.credentials).toBe("include");
      expect(init.headers).toEqual({
        "Content-Type": "application/json",
      });
      expect(JSON.parse(init.body as string)).toEqual({ name: "Proj 1" });
      expect(result).toEqual(saved);
    });
  });

  describe("updateDashboardProjectBookmark", () => {
    it("patches the bookmark flag for the encoded project id", async () => {
      const saved = { projectId: "p 1", name: "P", bookmarked: true, updatedAt: "now" };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(saved));

      const result = await updateDashboardProjectBookmark("p 1", true);

      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/projects/p%201/bookmark");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(init.body as string)).toEqual({ bookmarked: true });
      expect(result).toEqual(saved);
    });
  });

  describe("fetchDashboardTraces", () => {
    it("fetches traces with default limit and lookback", async () => {
      const traces = [makeTrace()];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ traces }));

      const result = await fetchDashboardTraces();

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/traces?limit=500&lookback=all&offset=0");
      expect(result).toEqual(traces);
    });

    it("includes an optional projectId filter", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ traces: [] }));

      await fetchDashboardTraces({ projectId: "proj-1", limit: 20 });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/dashboard/api/traces?limit=20&lookback=all&projectId=proj-1&offset=0",
      );
    });
  });

  describe("fetchDashboardTraceDetail", () => {
    it("fetches a single trace detail by encoded id", async () => {
      const detail: DashboardTraceDetail = {
        traceId: "trace 1",
        spanCount: 1,
        rootOperation: "root",
        spans: [],
      };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(detail));

      const result = await fetchDashboardTraceDetail("trace 1");

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/traces/trace%201");
      expect(result).toEqual(detail);
    });
  });

  describe("fetchDashboardProjectSpans", () => {
    it("fetches spans for a project with default pagination", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ spans: [] }));

      await fetchDashboardProjectSpans("proj-1");

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/dashboard/api/projects/proj-1/spans?lookback=all&limit=10000&offset=0",
      );
    });

    it("returns the uncapped total separately from the page of spans", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(
        jsonResponse({
          spans: [{ traceId: "t1", spanId: "s1", sequence: 1, operationName: "llm", durationMs: 1, status: "ok", startedAt: "2026-01-01T00:00:00.000Z" }],
          total: 44800,
        }),
      );

      await expect(fetchDashboardProjectSpans("proj-1")).resolves.toEqual({
        spans: [
          {
            traceId: "t1",
            spanId: "s1",
            sequence: 1,
            operationName: "llm",
            durationMs: 1,
            status: "ok",
            startedAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        total: 44800,
      });
    });

    it("honors provided lookback, limit and offset", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ spans: [] }));

      await fetchDashboardProjectSpans("proj-1", { lookback: "1d", limit: 50, offset: 100 });

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/dashboard/api/projects/proj-1/spans?lookback=1d&limit=50&offset=100",
      );
    });
  });

  describe("fetchDashboardMetrics", () => {
    it("falls through 404s to the first available metrics endpoint", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch
        .mockResolvedValueOnce(errorResponse(404, "not found"))
        .mockResolvedValueOnce(
          jsonResponse({ metrics: [{ id: "m2", name: "Beta" }, { name: "Alpha" }] }),
        );

      const result = await fetchDashboardMetrics();

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch.mock.calls[0][0]).toBe("http://localhost:4097/dashboard/api/metrics");
      expect(mockFetch.mock.calls[1][0]).toBe(
        "http://localhost:4097/dashboard/api/metric-definitions",
      );
      // sorted alphabetically by normalized name
      expect(result.map((metric) => metric.name)).toEqual(["Alpha", "Beta"]);
      expect(result[1].id).toBe("m2");
    });

    it("throws the last non-404 error when every path fails", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(500, "boom"));

      await expect(fetchDashboardMetrics()).rejects.toThrow(
        /Dashboard API request failed \(500\)/,
      );
    });

    it("throws a not-found error when every path 404s", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(404, "nope"));

      await expect(fetchDashboardMetrics()).rejects.toThrow(
        "Dashboard metrics endpoint was not found on the backend.",
      );
    });
  });

  describe("fetchDashboardMetricDetail", () => {
    it("normalizes a nested metric record from the first successful path", async () => {
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ metric: { id: "m1", name: "Accuracy" } }),
      );

      const result = await fetchDashboardMetricDetail("m1");

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe("http://localhost:4097/dashboard/api/metrics/m1");
      expect(result?.id).toBe("m1");
      expect(result?.name).toBe("Accuracy");
    });
  });

  describe("fetchHomeProjects", () => {
    it("maps dashboard projects into home Project entries", async () => {
      const projects: DashboardProjectItem[] = [
        { projectId: "sample-project", name: "Sample", traceCount: 3, experimentCount: 0, owner: null, lastActive: null, bookmarked: true },
        { projectId: "real-project", name: "Real", traceCount: 7, experimentCount: 2, owner: "owner@gmail.com", lastActive: "2026-01-01T00:00:00.000Z", bookmarked: false },
      ];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ projects }));

      const result = await fetchHomeProjects();

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        id: "sample-project",
        name: "Sample",
        isSample: true,
        logStreams: 3,
        bookmarked: true,
        lastModified: "No activity",
      });
      expect(result[1]).toMatchObject({
        id: "real-project",
        isSample: false,
        logStreams: 7,
        experiments: 2,
        owner: "owner@gmail.com",
        bookmarked: false,
      });
      expect(result[0]).toMatchObject({ experiments: 0, owner: "—" });
    });
  });

  describe("fetchProjectObservabilityTraces", () => {
    it("maps raw dashboard traces into observability traces", async () => {
      const traces = [
        makeTrace({
          traceId: "t1",
          inputValue: JSON.stringify({ prompt: "What is 2+2?", context: "math" }),
          status: "ok",
          tokens: { total: 100, prompt: 60, completion: 40 },
          cost: { usd: 0.0123 },
        }),
        makeTrace({
          traceId: "t2",
          inputValue: "plain text input",
          status: "error",
        }),
      ];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse({ traces }));

      const result = await fetchProjectObservabilityTraces("proj-1");

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe(
        "http://localhost:4097/dashboard/api/traces?limit=10000&lookback=all&projectId=proj-1&offset=0",
      );

      expect(result[0].input).toEqual({ role: "user", prompt: "What is 2+2?", context: "math" });
      expect(result[0].totalTokens).toBe(100);
      expect(result[0].promptTokens).toBe(60);
      expect(result[0].completionTokens).toBe(40);
      expect(result[0].costUsd).toBe(0.0123);
      expect(result[0].agentDecision).toBe(true);
      expect(result[0].toolErrorRate).toBe(0);

      expect(result[1].input).toEqual({ role: "user", prompt: "plain text input", context: "" });
      expect(result[1].agentDecision).toBe(false);
      expect(result[1].toolErrorRate).toBe(1);
      expect(result[1].toolSelectionQuality).toBe(false);
    });
  });

  describe("fetchAllProjectObservabilityTraces", () => {
    it("paginates until a page returns fewer rows than the page size", async () => {
      const page1 = Array.from({ length: 5000 }, (_, index) =>
        makeTrace({ traceId: `t-${index}` }),
      );
      const page2 = [makeTrace({ traceId: "t-last" })];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ traces: page1 }))
        .mockResolvedValueOnce(jsonResponse({ traces: page2 }));

      const result = await fetchAllProjectObservabilityTraces("proj-1");

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.length).toBe(5001);
      expect(result[0].traceId).toBe("t-0");
      expect(result[5000].traceId).toBe("t-last");
    });
  });

  describe("fetchAllDashboardProjectSpans", () => {
    it("paginates until all spans are loaded", async () => {
      const span = {
        traceId: "t1",
        spanId: "s1",
        sequence: 1,
        operationName: "llm",
        durationMs: 1,
        status: "ok" as const,
        startedAt: "2026-01-01T00:00:00.000Z",
      };
      const page1 = Array.from({ length: 10000 }, () => span);
      const page2 = [span];
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ spans: page1, total: 10001 }))
        .mockResolvedValueOnce(jsonResponse({ spans: page2, total: 10001 }));

      const result = await fetchAllDashboardProjectSpans("proj-1");

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.spans.length).toBe(10001);
      expect(result.total).toBe(10001);
    });
  });

  describe("fetchTraceDetailsAndMetricsForTraces", () => {
    it("computes detail metrics from fetched trace details", async () => {
      const trace = makeObservabilityTrace({ traceId: "t1", spanCount: 1, toolCalls: ["call-1"] });
      const detail: DashboardTraceDetail = {
        traceId: "t1",
        spanCount: 2,
        rootOperation: "root",
        spans: [
          {
            spanId: "s1",
            parentSpanId: null,
            operationName: "tool_call.search",
            startTimeUs: 0,
            durationMs: 10,
            status: "ok",
            attributes: { sessionId: "session-xyz" },
            events: [{ name: "tool_step.begin", timestamp: "2026-01-01T00:00:00.000Z" }],
          },
        ],
      };
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(jsonResponse(detail));

      const { detailMetricsByTraceId, traceDetailsByTraceId } =
        await fetchTraceDetailsAndMetricsForTraces([trace]);

      expect(traceDetailsByTraceId["t1"]).toEqual(detail);
      // spanCount keeps the larger of the list metadata, detail.spanCount, and
      // the materialized spans array so a truncated detail payload cannot drop
      // the toolbar total. toolSteps still double-counts this span: once because
      // its "tool_step.begin" event makes spanContainsPattern match the whole
      // span, and again because countToolStepEvents scans events directly.
      expect(detailMetricsByTraceId["t1"]).toEqual({
        sessionId: "session-xyz",
        spanCount: 2,
        toolCalls: 1,
        toolSteps: 2,
      });
    });

    it("falls back to the trace's own metrics when the detail fetch fails", async () => {
      const trace = makeObservabilityTrace({
        traceId: "t2",
        spanCount: 4,
        toolCalls: ["a", "b"],
        sessionId: "fallback-session",
      });
      const mockFetch = fetch as unknown as ReturnType<typeof vi.fn>;
      mockFetch.mockResolvedValue(errorResponse(500, "detail failed"));

      const { detailMetricsByTraceId, traceDetailsByTraceId } =
        await fetchTraceDetailsAndMetricsForTraces([trace]);

      expect(traceDetailsByTraceId["t2"]).toBeUndefined();
      expect(detailMetricsByTraceId["t2"]).toEqual({
        sessionId: "fallback-session",
        spanCount: 4,
        toolCalls: 2,
        toolSteps: 0,
      });
    });
  });

  describe("buildObservabilityStreams", () => {
    it("groups traces by stream id and sorts by trace count", () => {
      const traces = [
        makeObservabilityTrace({ traceId: "t1", streamId: "stream-a", createdAt: "2026-01-01T00:00:00.000Z" }),
        makeObservabilityTrace({ traceId: "t2", streamId: "stream-b", createdAt: "2026-01-02T00:00:00.000Z" }),
        makeObservabilityTrace({ traceId: "t3", streamId: "stream-b", createdAt: "2026-01-03T00:00:00.000Z" }),
      ];

      const streams = buildObservabilityStreams(traces);

      expect(streams).toHaveLength(2);
      expect(streams[0].id).toBe("stream-b");
      expect(streams[0].traceCount).toBe(2);
      expect(streams[1].id).toBe("stream-a");
      expect(streams[1].traceCount).toBe(1);
    });

    it("returns a default all-traces stream when there are no traces", () => {
      const streams = buildObservabilityStreams([]);
      expect(streams).toEqual([
        { id: "all-traces", name: "All Traces", source: "n/a", lastActivity: "No data", traceCount: 0 },
      ]);
    });
  });

  describe("getProjectNameFromId", () => {
    it("formats a dash/underscore separated id into title case", () => {
      expect(getProjectNameFromId("my_cool-project")).toBe("My Cool Project");
    });

    it("falls back to the original id when formatting produces an empty string", () => {
      expect(getProjectNameFromId("---")).toBe("---");
    });
  });

  describe("filterTracesByStream", () => {
    const traces = [
      makeObservabilityTrace({ traceId: "t1", streamId: "stream-a" }),
      makeObservabilityTrace({ traceId: "t2", streamId: "stream-b" }),
    ];

    it("returns every trace for the all-traces stream", () => {
      expect(filterTracesByStream(traces, "all-traces")).toEqual(traces);
    });

    it("filters to the matching stream id", () => {
      const result = filterTracesByStream(traces, "stream-b");
      expect(result).toEqual([traces[1]]);
    });
  });

  describe("findTraceById", () => {
    const traces = [makeObservabilityTrace({ traceId: "t1" }), makeObservabilityTrace({ traceId: "t2" })];

    it("returns the matching trace", () => {
      expect(findTraceById(traces, "t2")).toEqual(traces[1]);
    });

    it("returns null when no trace matches", () => {
      expect(findTraceById(traces, "missing")).toBeNull();
    });
  });

  describe("buildTraceDatasetStats", () => {
    it("aggregates counts across traces using fallback values", () => {
      const traces = [
        makeObservabilityTrace({ traceId: "t1", sessionId: "s1", spanCount: 2, toolCalls: ["a"] }),
        makeObservabilityTrace({ traceId: "t2", sessionId: "s1", spanCount: 3, toolCalls: ["a", "b"] }),
      ];

      const stats = buildTraceDatasetStats(traces);

      expect(stats).toEqual({ traces: 2, sessions: 1, spans: 5, toolCalls: 3, toolSteps: 0 });
    });

    it("prefers detail metrics overrides when provided", () => {
      const traces = [makeObservabilityTrace({ traceId: "t1", sessionId: "s1", spanCount: 2 })];
      const stats = buildTraceDatasetStats(traces, {
        t1: { sessionId: "s-detail", spanCount: 10, toolCalls: 5, toolSteps: 3 },
      });

      expect(stats).toEqual({ traces: 1, sessions: 1, spans: 10, toolCalls: 5, toolSteps: 3 });
    });
  });

  describe("buildExperimentSummariesFromTraces", () => {
    it("marks a model group as running when it has fewer than 3 traces", () => {
      const traces = [makeObservabilityTrace({ traceId: "t1", model: "gpt-4o", status: "ok" })];
      const [summary] = buildExperimentSummariesFromTraces(traces);
      expect(summary.status).toBe("running");
      expect(summary.traces).toBe(1);
    });

    it("marks a model group as failed when failure rate is high", () => {
      const traces = [
        makeObservabilityTrace({ traceId: "t1", model: "gpt-4o", status: "error", toolErrorRate: 1 }),
        makeObservabilityTrace({ traceId: "t2", model: "gpt-4o", status: "error", toolErrorRate: 1 }),
        makeObservabilityTrace({ traceId: "t3", model: "gpt-4o", status: "error", toolErrorRate: 1 }),
      ];
      const [summary] = buildExperimentSummariesFromTraces(traces);
      expect(summary.status).toBe("failed");
      expect(summary.score).toBeCloseTo(0, 5);
    });

    it("marks a model group as completed when it has enough successful traces", () => {
      const traces = [
        makeObservabilityTrace({ traceId: "t1", model: "gpt-4o", status: "ok", toolErrorRate: 0 }),
        makeObservabilityTrace({ traceId: "t2", model: "gpt-4o", status: "ok", toolErrorRate: 0 }),
        makeObservabilityTrace({ traceId: "t3", model: "gpt-4o", status: "ok", toolErrorRate: 0 }),
      ];
      const [summary] = buildExperimentSummariesFromTraces(traces);
      expect(summary.status).toBe("completed");
      expect(summary.score).toBeCloseTo(1, 5);
    });
  });
});
