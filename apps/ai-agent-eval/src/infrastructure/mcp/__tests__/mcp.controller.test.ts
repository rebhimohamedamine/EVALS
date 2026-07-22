import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AuthVariables } from "../../http/auth.middleware";
import { createMcpRoutes } from "../mcp.controller";
import type { McpUseCases } from "../tools/deps";
import { EvaluationRunNotFoundError } from "../../../application/evaluation-errors";
import type { EvaluationRunId } from "../../../domain/evaluation";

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
    getDataset: { execute: notCalled },
    listDatasets: { execute: notCalled },
    getTrace: { execute: notCalled },
    listTraces: { execute: notCalled },
  } as unknown as McpUseCases;
}

function buildApp(useCases: McpUseCases): Hono {
  const app = new Hono<{ Variables: AuthVariables }>();
  app.use("*", async (c, next) => {
    c.set("apiKey", "local-dev");
    await next();
  });
  app.route("/mcp", createMcpRoutes(useCases));
  return app;
}

async function mcpInitialize(app: Hono): Promise<string> {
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
  app: Hono,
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
  it("lists exactly the phase 1 read-only tools", async () => {
    const app = buildApp(unusedUseCases());
    const sessionId = await mcpInitialize(app);

    const result = (await mcpPost(app, sessionId, "tools/list")) as {
      tools?: { name: string }[];
    };

    expect(result.tools?.map((tool) => tool.name).sort()).toEqual(
      [
        "get_case",
        "get_execution_tree",
        "get_run",
        "get_trace",
        "list_failed_cases",
        "list_failed_traces",
        "list_metrics",
        "list_runs",
        "list_traces",
      ].sort(),
    );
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
});
