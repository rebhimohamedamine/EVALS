import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AuthVariables } from "../../http/auth.middleware";
import { createMcpRoutes } from "../mcp.controller";
import type { McpUseCases } from "../tools/deps";
import { EvaluationRunNotFoundError } from "../../../application/evaluation-errors";
import type { DatasetId, EvaluationRunId } from "../../../domain/evaluation";
import type { Trace } from "../../../domain/trace";
import { stopPgBoss } from "../../queue/pg-boss-queue";
import {
  createEphemeralTestDatabase,
  type EphemeralTestDatabase,
} from "../../persistence/__tests__/ephemeral-test-database";
import { createFakeAuthService } from "../../../application/__tests__/auth-fakes";
import { setAuthServiceForProjectAuth } from "../../http/project-auth";

const MCP_ACCEPT = "application/json, text/event-stream";
const MCP_PROTOCOL_VERSION = "2024-11-05";

async function parseSseResponse(res: Response): Promise<unknown[]> {
  const text = await res.text();
  const results: unknown[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("data: ")) {
      const payload = line.slice(6).trim();
      if (payload) {
        try {
          results.push(JSON.parse(payload));
        } catch {
          // skip non-JSON lines
        }
      }
    }
  }
  return results;
}

function findJsonRpcResult(messages: unknown[], id: number): unknown {
  const message = messages.find(
    (m): m is { id?: number; result?: unknown } =>
      typeof m === "object" &&
      m !== null &&
      "id" in m &&
      (m as { id?: number }).id === id &&
      "result" in m,
  );
  return message && "result" in message
    ? (message as { result: unknown }).result
    : undefined;
}

/** Every use case throws unless a test overrides it — mirrors red-team.controller.test.ts's unusedUseCases(). */
function unusedUseCases(): McpUseCases {
  const notCalled = () => {
    throw new Error("not expected to be called by this test");
  };
  return {
    getEvaluationRun: { execute: notCalled },
    listEvaluationRuns: { execute: notCalled },
    listEvaluationResults: { execute: notCalled },
    listEvaluationRunSummaries: { execute: notCalled },
    compareVersions: { execute: notCalled },
    getDataset: { execute: notCalled },
    listDatasets: { execute: notCalled },
    getTrace: { execute: notCalled },
    listTraces: { execute: notCalled },
    startEvaluationRun: { execute: notCalled },
    executeEvaluationInline: { execute: notCalled },
    diagnosticStore: { getIssue: notCalled, listIssues: notCalled, setIssueStatus: notCalled },
    runDiagnosticScan: { execute: notCalled },
    verifyDiagnosticFix: { execute: notCalled },
  } as unknown as McpUseCases;
}

// Unrestricted (no projectId/orgId) API key minted below, once, via the
// in-memory fake AuthService — authorizeApiKeyProjectAccess (used by every
// dataset/run-scoped tool) now resolves identities through a real
// AuthService, with no more "local-dev" bypass, so tests need a key it can
// actually resolve rather than an arbitrary literal.
let testApiKey = "unset";

function buildApp(useCases: McpUseCases): Hono<{ Variables: AuthVariables }> {
  const app = new Hono<{ Variables: AuthVariables }>();
  app.use("*", async (c, next) => {
    c.set("apiKey", testApiKey);
    await next();
  });
  app.route("/mcp", createMcpRoutes(useCases));
  return app;
}

async function mcpInitialize(
  app: Hono<{ Variables: AuthVariables }>,
): Promise<string> {
  const res = await app.request("http://localhost/mcp", {
    method: "POST",
    headers: { Accept: MCP_ACCEPT, "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "test", version: "1.0" },
      },
    }),
  });
  expect(res.status).toBe(200);
  const sessionId = res.headers.get("mcp-session-id");
  expect(sessionId).toBeTruthy();
  await res.body?.cancel();
  return sessionId!;
}

async function mcpPost(
  app: Hono<{ Variables: AuthVariables }>,
  sessionId: string,
  method: string,
  params?: Record<string, unknown>,
  id = 1,
): Promise<unknown> {
  const res = await app.request("http://localhost/mcp", {
    method: "POST",
    headers: {
      Accept: MCP_ACCEPT,
      "Content-Type": "application/json",
      "mcp-session-id": sessionId,
      "mcp-protocol-version": MCP_PROTOCOL_VERSION,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} }),
  });
  expect(res.status).toBe(200);
  const messages = await parseSseResponse(res);
  const result = findJsonRpcResult(messages, id);
  expect(result).toBeDefined();
  return result;
}

function toolText(result: unknown): string {
  const content = (result as { content?: { type: string; text: string }[] })
    .content;
  const text = content?.find((c) => c.type === "text")?.text;
  expect(text).toBeDefined();
  return text!;
}

describe("MCP controller", () => {
  beforeAll(async () => {
    const authCtx = createFakeAuthService();
    setAuthServiceForProjectAuth(authCtx.authService);
    const { secret } = await authCtx.apiKeyStore.create({
      name: "mcp-test",
      projectId: null,
      orgId: null,
      createdBy: null,
    });
    testApiKey = secret;
  });

  it("lists all phase 1 + 2 + 3 tools by default", async () => {
    const app = buildApp(unusedUseCases());
    const sessionId = await mcpInitialize(app);

    const result = (await mcpPost(app, sessionId, "tools/list")) as {
      tools?: { name: string }[];
    };

    expect(result.tools?.map((tool) => tool.name).sort()).toEqual(
      [
        // phase 1
        "get_case",
        "get_execution_tree",
        "get_run",
        "get_trace",
        "list_failed_cases",
        "list_failed_traces",
        "list_metrics",
        "list_runs",
        "list_traces",
        // phase 2
        "compare_runs",
        "compare_metrics",
        "metric_history",
        "generate_report",
        "generate_regression_report",
        "export_markdown",
        "search_traces",
        "explain_case",
        // phase 3
        "run_evaluation",
        "rerun",
        "rerun_failed_cases",
        "submit_case_results",
        // diagnostics
        "list_diagnostic_issues",
        "get_diagnostic_issue",
        "verify_diagnostic_fix",
        "run_diagnostic_scan",
        "resolve_diagnostic_issue",
        "reopen_diagnostic_issue",
      ].sort(),
    );
  });

  it("MCP_READ_ONLY=1 hides the write tools entirely, not just denies them", async () => {
    const original = process.env["MCP_READ_ONLY"];
    process.env["MCP_READ_ONLY"] = "1";
    try {
      const app = buildApp(unusedUseCases());
      const sessionId = await mcpInitialize(app);
      const result = (await mcpPost(app, sessionId, "tools/list")) as {
        tools?: { name: string }[];
      };
      const names = result.tools?.map((tool) => tool.name) ?? [];
      expect(names).not.toContain("run_evaluation");
      expect(names).not.toContain("rerun");
      expect(names).not.toContain("rerun_failed_cases");
      expect(names).not.toContain("submit_case_results");
      expect(names).not.toContain("run_diagnostic_scan");
      expect(names).not.toContain("resolve_diagnostic_issue");
      expect(names).not.toContain("reopen_diagnostic_issue");
      expect(names).toContain("verify_diagnostic_fix");
      expect(names).toContain("list_runs");
    } finally {
      if (original === undefined) delete process.env["MCP_READ_ONLY"];
      else process.env["MCP_READ_ONLY"] = original;
    }
  });

  it("list_metrics returns the sql pack without needing any use cases", async () => {
    const app = buildApp(unusedUseCases());
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "list_metrics",
      arguments: { pack: "sql" },
    });

    const data = JSON.parse(toolText(result)) as {
      pack?: string;
      metrics?: { id: string }[];
    };
    expect(data.pack).toBe("sql");
    expect(data.metrics?.map((metric) => metric.id)).toContain(
      "sql_exact_match",
    );
  });

  it("list_metrics reports an unknown pack as tool content, not a crash", async () => {
    const app = buildApp(unusedUseCases());
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "list_metrics",
      arguments: { pack: "does-not-exist" },
    });

    const data = JSON.parse(toolText(result)) as { error?: string };
    expect(data.error).toContain("Unknown metric pack");
  });

  it("get_run surfaces a not-found run as tool content, not a 500", async () => {
    const useCases = unusedUseCases();
    useCases.getEvaluationRun = {
      execute: async (id: EvaluationRunId) => {
        throw new EvaluationRunNotFoundError(id);
      },
    } as unknown as McpUseCases["getEvaluationRun"];

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "get_run",
      arguments: { runId: "missing-run" },
    });

    const data = JSON.parse(toolText(result)) as { error?: string };
    expect(data.error).toContain("Evaluation run not found");
  });

  it("compare_metrics computes a per-metric delta between two runs", async () => {
    const useCases = unusedUseCases();
    useCases.getEvaluationRun = {
      execute: async (id: EvaluationRunId) => ({
        id,
        datasetId: "dataset-1" as DatasetId,
        agentVersion: "v1",
        agentUrl: "http://agent",
        metrics: { sql: [], chart: [], tool: [], overall: [], span: [], trace: [], session: [] },
        status: "completed",
        errorMessage: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        startedAt: new Date("2026-01-01T00:00:00.000Z"),
        completedAt: new Date("2026-01-01T00:05:00.000Z"),
      }),
    } as unknown as McpUseCases["getEvaluationRun"];
    useCases.getDataset = {
      execute: async () => ({
        dataset: {
          id: "dataset-1",
          projectId: "proj-1",
          name: "d",
          description: "",
          sourceType: "custom",
          sourceMetadata: {},
          currentVersionId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        examples: [],
      }),
    } as unknown as McpUseCases["getDataset"];
    useCases.listEvaluationResults = {
      execute: async (runId: EvaluationRunId) => [
        {
          id: `res-${runId}`,
          runId,
          exampleId: "ex-1",
          agentOutput: "output",
          metrics: [
            {
              metric: "goal_completion",
              category: "overall",
              score: runId === "run-a" ? 0.5 : 0.9,
              passed: true,
            },
          ],
          createdAt: new Date(),
        },
      ],
    } as unknown as McpUseCases["listEvaluationResults"];

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "compare_metrics",
      arguments: { runIds: ["run-a", "run-b"], metrics: ["goal_completion"] },
    });

    const data = JSON.parse(toolText(result)) as {
      deltas?: Array<{
        metric: string;
        baseline: { value: number };
        compared: Array<{ value: number; delta: number }>;
      }>;
    };
    expect(data.deltas?.[0]?.metric).toBe("goal_completion");
    expect(data.deltas?.[0]?.baseline.value).toBe(0.5);
    expect(data.deltas?.[0]?.compared[0]?.value).toBe(0.9);
    expect(data.deltas?.[0]?.compared[0]?.delta).toBeCloseTo(0.4);
  });

  it("search_traces matches on input/output substring within the scanned window", async () => {
    const useCases = unusedUseCases();
    const traces: Trace[] = [
      {
        id: "trace-1",
        projectId: "proj-1",
        conversationId: "conv-1",
        agentVersion: "v1",
        modelName: "gpt-test",
        input: "SELECT * FROM orders JOIN customers",
        output: "42 rows",
        steps: [],
        status: "completed",
        error: null,
        totalLatencyMs: 100,
        totalTokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        metadata: {},
        startedAt: new Date(),
        endedAt: new Date(),
        apiKey: "mcp-test-key",
      },
      {
        id: "trace-2",
        projectId: "proj-1",
        conversationId: "conv-2",
        agentVersion: "v1",
        modelName: "gpt-test",
        input: "unrelated question",
        output: "unrelated answer",
        steps: [],
        status: "completed",
        error: null,
        totalLatencyMs: 50,
        totalTokenUsage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        metadata: {},
        startedAt: new Date(),
        endedAt: new Date(),
        apiKey: "mcp-test-key",
      },
    ] as unknown as Trace[];
    useCases.listTraces = {
      execute: async () => traces,
    } as unknown as McpUseCases["listTraces"];

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "search_traces",
      arguments: { query: "orders" },
    });

    const data = JSON.parse(toolText(result)) as {
      scannedCount: number;
      matchedCount: number;
      traces: Array<{ id: string }>;
    };
    expect(data.scannedCount).toBe(2);
    expect(data.matchedCount).toBe(1);
    expect(data.traces[0]?.id).toBe("trace-1");
  });

  it("export_markdown renders a run_summary report passed straight through", async () => {
    const app = buildApp(unusedUseCases());
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "export_markdown",
      arguments: {
        report: {
          kind: "run_summary",
          run: {
            id: "run-1",
            datasetId: "dataset-1",
            agentVersion: "v1",
            status: "completed",
            createdAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
          },
          totalCases: 1,
          passRate: 1,
          avgScore: 1,
          categoryAvgScores: {},
          categoryPassRates: {},
          overallMetricAvgScores: {},
          overallMetricPassRates: {},
          worstCases: [],
        },
      },
    });

    const data = JSON.parse(toolText(result)) as { markdown: string };
    expect(data.markdown).toContain("# Evaluation run summary — run-1");
  });

  it("run_evaluation without confirm previews instead of starting anything", async () => {
    const useCases = unusedUseCases();
    useCases.getDataset = {
      execute: async () => ({
        dataset: {
          id: "dataset-1",
          projectId: "proj-1",
          name: "d",
          description: "",
          sourceType: "custom",
          sourceMetadata: {},
          currentVersionId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        examples: [
          { id: "ex-1", datasetId: "dataset-1", versionId: null, input: "q", output: null, context: null, goldenOutput: "a", metadata: {}, createdAt: new Date() },
          { id: "ex-2", datasetId: "dataset-1", versionId: null, input: "q2", output: null, context: null, goldenOutput: "a2", metadata: {}, createdAt: new Date() },
        ],
      }),
    } as unknown as McpUseCases["getDataset"];
    // startEvaluationRun deliberately left as notCalled() — preview must never reach it.

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "run_evaluation",
      arguments: { datasetId: "dataset-1", agentVersion: "v1", agentUrl: "http://agent.example" },
    });

    const data = JSON.parse(toolText(result)) as {
      preview?: { exampleCount: number };
    };
    expect(data.preview?.exampleCount).toBe(2);
  });

  it("rerun_failed_cases reports nothing to do when every case passed", async () => {
    const useCases = unusedUseCases();
    useCases.getEvaluationRun = {
      execute: async (id: EvaluationRunId) => ({
        id,
        datasetId: "dataset-1" as DatasetId,
        agentVersion: "v1",
        agentUrl: "http://agent.example",
        metrics: { sql: [], chart: [], tool: [], overall: [], span: [], trace: [], session: [] },
        status: "completed",
        errorMessage: null,
        createdAt: new Date(),
        startedAt: new Date(),
        completedAt: new Date(),
      }),
    } as unknown as McpUseCases["getEvaluationRun"];
    useCases.getDataset = {
      execute: async () => ({
        dataset: {
          id: "dataset-1",
          projectId: "proj-1",
          name: "d",
          description: "",
          sourceType: "custom",
          sourceMetadata: {},
          currentVersionId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        examples: [],
      }),
    } as unknown as McpUseCases["getDataset"];
    useCases.listEvaluationResults = {
      execute: async () => [
        {
          id: "res-1",
          runId: "run-1",
          exampleId: "ex-1",
          agentOutput: "ok",
          metrics: [{ metric: "goal_completion", category: "trace", score: 1, passed: true }],
          createdAt: new Date(),
        },
      ],
    } as unknown as McpUseCases["listEvaluationResults"];

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "rerun_failed_cases",
      arguments: { runId: "run-1" },
    });

    const data = JSON.parse(toolText(result)) as { message?: string };
    expect(data.message).toContain("No failed cases");
  });

  it("rerun_failed_cases with exampleIds only targets the requested subset of failures", async () => {
    const useCases = unusedUseCases();
    useCases.getEvaluationRun = {
      execute: async (id: EvaluationRunId) => ({
        id,
        datasetId: "dataset-1" as DatasetId,
        agentUrl: "http://agent.example",
        agentVersion: "v1",
        metrics: { sql: [], chart: [], tool: [], overall: [], span: [], trace: [], session: [] },
        status: "completed",
        errorMessage: null,
        createdAt: new Date(),
        startedAt: new Date(),
        completedAt: new Date(),
      }),
    } as unknown as McpUseCases["getEvaluationRun"];
    useCases.getDataset = {
      execute: async () => ({
        dataset: {
          id: "dataset-1",
          projectId: "proj-1",
          name: "d",
          description: "",
          sourceType: "custom",
          sourceMetadata: {},
          currentVersionId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        examples: [],
      }),
    } as unknown as McpUseCases["getDataset"];
    useCases.listEvaluationResults = {
      execute: async () => [
        {
          id: "res-judge-error",
          runId: "run-1",
          exampleId: "ba1088a3",
          agentOutput: "truncated",
          metrics: [{ metric: "faithfulness", category: "span", score: 0, passed: false }],
          createdAt: new Date(),
        },
        {
          id: "res-fabrication",
          runId: "run-1",
          exampleId: "ex-fabricated-stat",
          agentOutput: "made up numbers",
          metrics: [{ metric: "faithfulness", category: "span", score: 0.1, passed: false }],
          createdAt: new Date(),
        },
      ],
    } as unknown as McpUseCases["listEvaluationResults"];

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "rerun_failed_cases",
      arguments: { runId: "run-1", exampleIds: ["ba1088a3"] },
    });

    const data = JSON.parse(toolText(result)) as {
      preview?: { totalFailedCount: number; targetCount: number; exampleIds: string[] };
    };
    expect(data.preview?.totalFailedCount).toBe(2);
    expect(data.preview?.targetCount).toBe(1);
    expect(data.preview?.exampleIds).toEqual(["ba1088a3"]);
  });

  it("submit_case_results previews the targeted case's current score without rescoring it", async () => {
    const useCases = unusedUseCases();
    useCases.getEvaluationRun = {
      execute: async (id: EvaluationRunId) => ({
        id,
        datasetId: "dataset-1" as DatasetId,
        agentUrl: "inline://",
        agentVersion: "v1",
        metrics: { sql: [], chart: [], tool: [], overall: [], span: [], trace: [], session: [] },
        status: "completed",
        errorMessage: null,
        createdAt: new Date(),
        startedAt: new Date(),
        completedAt: new Date(),
      }),
    } as unknown as McpUseCases["getEvaluationRun"];
    useCases.getDataset = {
      execute: async () => ({
        dataset: {
          id: "dataset-1",
          projectId: "proj-1",
          name: "d",
          description: "",
          sourceType: "custom",
          sourceMetadata: {},
          currentVersionId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        examples: [],
      }),
    } as unknown as McpUseCases["getDataset"];
    useCases.listEvaluationResults = {
      execute: async () => [
        {
          id: "res-judge-error",
          runId: "run-1",
          exampleId: "ba1088a3",
          agentOutput: "truncated",
          metrics: [{ metric: "faithfulness", category: "span", score: 0, passed: false }],
          createdAt: new Date(),
        },
      ],
    } as unknown as McpUseCases["listEvaluationResults"];
    // executeEvaluationInline deliberately left as notCalled() — preview must never reach it.

    const app = buildApp(useCases);
    const sessionId = await mcpInitialize(app);

    const result = await mcpPost(app, sessionId, "tools/call", {
      name: "submit_case_results",
      arguments: {
        runId: "run-1",
        outputs: [{ exampleId: "ba1088a3", generatedOutput: "the corrected, complete output" }],
      },
    });

    const data = JSON.parse(toolText(result)) as {
      preview?: { targets: Array<{ exampleId: string; currentlyPassed: boolean | null }> };
    };
    expect(data.preview?.targets[0]?.exampleId).toBe("ba1088a3");
    expect(data.preview?.targets[0]?.currentlyPassed).toBe(false);
  });

  // Needs a real, reachable Postgres (see ephemeral-test-database.ts); skip
  // rather than crash when DATABASE_URL isn't configured (e.g. plain CI).
  describe.skipIf(!process.env["DATABASE_URL"])("run_evaluation confirm — real enqueue", () => {
    let testDb: EphemeralTestDatabase;
    const originalDatabaseUrl = process.env["DATABASE_URL"];

    beforeAll(async () => {
      testDb = await createEphemeralTestDatabase();
      process.env["DATABASE_URL"] = testDb.databaseUrl;
    }, 60_000);

    afterAll(async () => {
      await stopPgBoss();
      await testDb.drop();
      if (originalDatabaseUrl === undefined) delete process.env["DATABASE_URL"];
      else process.env["DATABASE_URL"] = originalDatabaseUrl;
    }, 30_000);

    it("creates the run and enqueues a real job", async () => {
      const useCases = unusedUseCases();
      useCases.getDataset = {
        execute: async () => ({
          dataset: {
            id: "dataset-1",
            projectId: "proj-1",
            name: "d",
            description: "",
            sourceType: "custom",
            sourceMetadata: {},
            currentVersionId: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          examples: [],
        }),
      } as unknown as McpUseCases["getDataset"];
      useCases.startEvaluationRun = {
        execute: async (command: {
          datasetId: string;
          agentVersion: string;
          agentUrl: string;
          metrics: unknown;
        }) => ({
          id: "run-new",
          datasetId: command.datasetId,
          agentVersion: command.agentVersion,
          agentUrl: command.agentUrl,
          metrics: command.metrics,
          status: "pending",
          errorMessage: null,
          createdAt: new Date(),
          startedAt: null,
          completedAt: null,
        }),
      } as unknown as McpUseCases["startEvaluationRun"];

      const app = buildApp(useCases);
      const sessionId = await mcpInitialize(app);

      const result = await mcpPost(app, sessionId, "tools/call", {
        name: "run_evaluation",
        arguments: {
          datasetId: "dataset-1",
          agentVersion: "v1",
          agentUrl: "http://agent.example",
          confirm: true,
        },
      });

      const data = JSON.parse(toolText(result)) as {
        run?: { id: string };
        jobId?: string;
        status?: string;
      };
      expect(data.run?.id).toBe("run-new");
      expect(data.status).toBe("queued");
      expect(typeof data.jobId).toBe("string");
      expect(data.jobId?.length).toBeGreaterThan(0);
    }, 20_000);
  });
});
