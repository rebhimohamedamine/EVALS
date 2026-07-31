import { describe, expect, it } from "vitest";
import { buildExperimentsDashboardData } from "@/lib/experiments";
import type { DashboardTraceDetail, TraceDetailMetrics, ObservabilityTrace } from "@/types/observability";

function makeTrace(overrides: Partial<ObservabilityTrace> & { traceId: string }): ObservabilityTrace {
  return {
    streamId: "qa-chats",
    sessionId: `sess-${overrides.traceId}`,
    createdAt: "2026-01-01T10:00:00.000Z",
    input: { role: "user", prompt: "What is 2+2?", context: "" },
    output: "4",
    agentDecision: true,
    toolErrorRate: 0,
    toolSelectionQuality: true,
    spanCount: 3,
    durationMs: 120,
    model: "gpt-4.1-mini",
    status: "ok",
    totalTokens: 500,
    toolCalls: ["calculator"],
    ...overrides,
  };
}

function build(
  traces: ObservabilityTrace[],
  traceDetailsByTraceId: Record<string, DashboardTraceDetail> = {},
  detailMetricsByTraceId: Record<string, TraceDetailMetrics> = {},
) {
  return buildExperimentsDashboardData({
    projectId: "proj-1",
    projectName: "My First Project",
    traces,
    traceDetailsByTraceId,
    detailMetricsByTraceId,
  });
}

describe("buildExperimentsDashboardData", () => {
  it("returns an empty dashboard shape for no traces", () => {
    const data = build([]);

    expect(data.runs).toEqual([]);
    expect(data.summary).toEqual({
      totalRuns: 0,
      bestEmScore: 0,
      bestExecutionAccuracy: 0,
      latestRun: null,
      averageCost: 0,
      averageLatencyMs: 0,
      failureRateTrend: [],
      mostCommonFailureType: "None",
    });
    expect(data.filterOptions).toEqual({
      datasets: [],
      models: [],
      benchmarks: [],
      promptVersions: [],
    });
  });

  it("derives a passing case from a trace with no detail record", () => {
    const trace = makeTrace({ traceId: "trace-1" });
    const data = build([trace]);

    expect(data.runs).toHaveLength(1);
    const [run] = data.runs;
    expect(run.cases).toHaveLength(1);

    const [evalCase] = run.cases;
    expect(evalCase.traceId).toBe("trace-1");
    expect(evalCase.sessionId).toBe("sess-trace-1");
    expect(evalCase.question).toBe("What is 2+2?");
    expect(evalCase.finalAnswer).toBe("4");
    expect(evalCase.executionResult).toBe("Passed");
    expect(evalCase.exactMatchResult).toBe("Passed");
    expect(evalCase.errorCategory).toBe("None");
    expect(evalCase.failureType).toBe("Passed benchmark case");
    expect(evalCase.annotationStatus).toBe("Reviewed");
    expect(evalCase.agentGeneratedSql).toBeNull();
    expect(evalCase.groundTruthSql).toBeNull();
    expect(evalCase.sqlValidity).toBe("Unknown");
    expect(evalCase.databaseId).toBe("qa-chats");
    expect(evalCase.toolCallsUsed).toEqual(["calculator"]);
    expect(evalCase.retryAttempts).toBe(0);
    expect(evalCase.spanBreakdown).toEqual({ total: 3, tool: 0, retriever: 0, llm: 0, chain: 3 });
    expect(evalCase.softMatchScore).toBe(1);
    expect(evalCase.costUsd).toBeCloseTo(0.0075, 5);
    expect(evalCase.toolCallSuccessRate).toBe(100);
    expect(evalCase.traceCoverage).toBe(100);
    expect(evalCase.tags).toEqual(["qa-chats", "gpt-4.1-mini", "internal", "none"]);
    expect(evalCase.traceLink).toBe(
      "/dashboard/projects/proj-1/traces/trace-1?sessionId=sess-trace-1",
    );
    expect(evalCase.reviewerNotes).toBe("Internal case completed without a trace-level error.");
  });

  it("infers a failure category from the trace output text and marks the case pending", () => {
    const trace = makeTrace({
      traceId: "trace-timeout",
      status: "error",
      output: "Execution timeout occurred while contacting the downstream service.",
      input: { role: "user", prompt: "Fetch my balance", context: "" },
    });
    const data = build([trace]);
    const [evalCase] = data.runs[0].cases;

    expect(evalCase.executionResult).toBe("Failed");
    expect(evalCase.errorCategory).toBe("Execution timeout");
    expect(evalCase.failureType).toBe("Execution timeout");
    expect(evalCase.annotationStatus).toBe("Pending");
    expect(evalCase.reviewerNotes).toBe(
      "Review the trace for execution timeout and compare the produced answer against the expected benchmark behavior.",
    );
    expect(evalCase.softMatchScore).toBe(0);
  });

  it("groups traces into a single run by dataset, model and day, and flags it failed once the failure ratio is high enough", () => {
    const passing = makeTrace({ traceId: "trace-a", createdAt: "2026-01-01T10:00:00.000Z" });
    const failingTimeout = makeTrace({
      traceId: "trace-b",
      createdAt: "2026-01-01T11:00:00.000Z",
      status: "error",
      output: "Execution timeout occurred while contacting the downstream service.",
    });
    const failingSyntax = makeTrace({
      traceId: "trace-c",
      createdAt: "2026-01-01T12:00:00.000Z",
      status: "error",
      output: "There was a syntax problem in the generated code.",
    });

    const data = build([passing, failingTimeout, failingSyntax]);

    expect(data.runs).toHaveLength(1);
    const [run] = data.runs;
    expect(run.datasetName).toBe("Qa Chats");
    expect(run.modelUsed).toBe("gpt-4.1-mini");
    expect(run.totalExamples).toBe(3);
    expect(run.passed).toBe(1);
    expect(run.failed).toBe(2);
    expect(run.runStatus).toBe("failed");
    expect(run.reviewerStatus).toBe("Needs review");
    expect(run.promptVersion).toBe("prompt-qa-cha-01");
    expect(run.evaluationStrategy).toBe("Trace + output review");
    expect(run.createdBy).toEqual({ name: "Workspace", email: "my-first-project@local" });
    // The run's createdAt tracks the most recent trace in the group.
    expect(run.createdAt).toBe("2026-01-01T12:00:00.000Z");
    expect(run.failureCategoryDistribution).toEqual(
      expect.arrayContaining([
        { category: "Execution timeout", count: 1 },
        { category: "Syntax issue", count: 1 },
      ]),
    );
  });

  it("keeps a run 'running' while it has 2 or fewer examples, even with failures", () => {
    const failing = makeTrace({ traceId: "trace-x", status: "error", output: "Execution timeout." });
    const passing = makeTrace({ traceId: "trace-y", createdAt: "2026-01-01T10:05:00.000Z" });

    const data = build([failing, passing]);

    expect(data.runs).toHaveLength(1);
    expect(data.runs[0].totalExamples).toBe(2);
    expect(data.runs[0].runStatus).toBe("running");
  });

  it("marks an older run with no failures as completed", () => {
    const traces = [
      makeTrace({ traceId: "trace-1", createdAt: "2026-01-01T09:00:00.000Z" }),
      makeTrace({ traceId: "trace-2", createdAt: "2026-01-01T10:00:00.000Z" }),
      makeTrace({ traceId: "trace-3", createdAt: "2026-01-01T11:00:00.000Z" }),
    ];

    const data = build(traces);

    expect(data.runs).toHaveLength(1);
    const [run] = data.runs;
    expect(run.failed).toBe(0);
    expect(run.runStatus).toBe("completed");
    expect(run.reviewerStatus).toBe("Reviewed");
  });

  it("separates traces into distinct runs when the model or the day differs", () => {
    const traces = [
      makeTrace({ traceId: "trace-1", model: "gpt-4.1-mini" }),
      makeTrace({ traceId: "trace-2", model: "claude-haiku" }),
      makeTrace({ traceId: "trace-3", createdAt: "2026-02-15T10:00:00.000Z" }),
    ];

    const data = build(traces);

    expect(data.runs).toHaveLength(3);
    expect(new Set(data.runs.map((run) => run.modelUsed))).toEqual(
      new Set(["gpt-4.1-mini", "claude-haiku"]),
    );
  });

  it("extracts predicted and ground-truth SQL from spans and the question text, computing an exact match", () => {
    const trace = makeTrace({
      traceId: "trace-sql-1",
      streamId: "bird-eval",
      spanCount: 8,
      createdAt: "2026-02-01T09:00:00.000Z",
      input: {
        role: "user",
        prompt:
          "How many orders were placed last month?\n\nGolden SQL: SELECT COUNT(*) FROM orders WHERE month = 'last'",
        context: "",
      },
    });

    const detail: DashboardTraceDetail = {
      traceId: "trace-sql-1",
      spanCount: 6,
      rootOperation: "chain.run",
      spans: [
        {
          spanId: "span-1",
          parentSpanId: null,
          operationName: "messages",
          startTimeUs: 0,
          durationMs: 5,
          status: "ok",
          attributes: {
            direction: "in",
            "input.value": JSON.stringify({ text: trace.input.prompt }),
          },
          events: [],
        },
        {
          spanId: "span-2",
          parentSpanId: "span-1",
          operationName: "tool.sql_executor",
          startTimeUs: 10,
          durationMs: 40,
          status: "ok",
          attributes: {
            "input.value": JSON.stringify({ query: "SELECT COUNT(*) FROM orders WHERE month = 'last'" }),
          },
          events: [],
        },
        {
          spanId: "span-3",
          parentSpanId: "span-1",
          operationName: "messages",
          startTimeUs: 60,
          durationMs: 5,
          status: "ok",
          attributes: {
            direction: "out",
            "output.value": JSON.stringify({
              sqlQuery: "select count(*) from orders where month = 'last'",
              text: "Here is the result: 42 orders were placed last month.",
            }),
          },
          events: [],
        },
        {
          spanId: "span-4",
          parentSpanId: "span-1",
          operationName: "tool.retry_handler",
          startTimeUs: 65,
          durationMs: 5,
          status: "ok",
          attributes: {},
          events: [{ name: "retry_attempt", timestamp: "2026-02-01T09:00:01.000Z" }],
        },
        {
          spanId: "span-5",
          parentSpanId: "span-1",
          operationName: "retrieval.vector_search",
          startTimeUs: 70,
          durationMs: 5,
          status: "ok",
          attributes: {},
          events: [],
        },
        {
          spanId: "span-6",
          parentSpanId: "span-1",
          operationName: "llm.completion",
          startTimeUs: 75,
          durationMs: 5,
          status: "ok",
          attributes: {},
          events: [],
        },
      ],
    };

    const data = build([trace], { "trace-sql-1": detail });
    const [evalCase] = data.runs[0].cases;

    expect(evalCase.agentGeneratedSql).toBe("SELECT COUNT(*) FROM orders WHERE month = 'last'");
    expect(evalCase.groundTruthSql).toBe("SELECT COUNT(*) FROM orders WHERE month = 'last'");
    expect(evalCase.exactMatchResult).toBe("Passed");
    expect(evalCase.sqlValidity).toBe("Valid");
    expect(evalCase.finalAnswer).toBe("Here is the result: 42 orders were placed last month.");
    expect(evalCase.retryAttempts).toBe(2);
    expect(evalCase.toolCallsUsed).toEqual(["sql_executor", "retry_handler"]);
    expect(evalCase.spanBreakdown).toEqual({ total: 6, tool: 2, retriever: 1, llm: 1, chain: 2 });
    expect(evalCase.traceCoverage).toBe(75);
    expect(evalCase.toolCallSuccessRate).toBe(84);
    expect(evalCase.softMatchScore).toBe(0.98);
    expect(evalCase.tags).toEqual(["bird-eval", "gpt-4.1-mini", "bird", "none"]);
    expect(data.runs[0].benchmarkType).toBe("BIRD");
    expect(data.runs[0].evaluationStrategy).toBe("Execution + SQL review");
  });

  it("aggregates run-level summary statistics and deduplicated, sorted filter options", () => {
    const traces = [
      makeTrace({ traceId: "trace-1", model: "gpt-4.1-mini", durationMs: 100, totalTokens: 400 }),
      makeTrace({
        traceId: "trace-2",
        model: "claude-haiku",
        status: "error",
        output: "Execution timeout occurred while contacting the downstream service.",
        durationMs: 300,
        totalTokens: 900,
        createdAt: "2026-01-05T10:00:00.000Z",
      }),
    ];

    const data = build(traces);

    expect(data.summary.totalRuns).toBe(2);
    expect(data.summary.bestExecutionAccuracy).toBe(1);
    expect(data.summary.bestEmScore).toBe(1);
    expect(data.summary.mostCommonFailureType).toBe("Execution timeout");
    expect(data.summary.failureRateTrend.length).toBeLessThanOrEqual(2);
    expect(data.filterOptions.models).toEqual(["claude-haiku", "gpt-4.1-mini"]);
    expect(data.filterOptions.datasets).toEqual(["Qa Chats"]);
    expect(data.filterOptions.benchmarks).toEqual(["Internal"]);
  });
});
