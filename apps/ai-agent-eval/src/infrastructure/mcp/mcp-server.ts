import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRunTools } from "./tools/runs.tools";
import { registerTraceTools } from "./tools/traces.tools";
import { registerMetricTools } from "./tools/metrics.tools";
import { registerCaseTools } from "./tools/cases.tools";
import { registerReportTools } from "./tools/reports.tools";
import { registerEvaluationTools } from "./tools/evaluations.tools";
import {
  registerDiagnosticReadTools,
  registerDiagnosticWriteTools,
} from "./tools/diagnostics.tools";
import type { McpToolDeps } from "./tools/deps";

function isReadOnly(): boolean {
  return process.env["MCP_READ_ONLY"] === "1";
}

export function createMcpServer(deps: McpToolDeps): McpServer {
  const server = new McpServer(
    { name: "evals", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  registerRunTools(server, deps);
  registerTraceTools(server, deps);
  registerMetricTools(server, deps);
  registerCaseTools(server, deps);
  registerReportTools(server, deps);
  registerDiagnosticReadTools(server, deps);

  // Write tools don't exist in the tool list at all under MCP_READ_ONLY=1 —
  // not just permission-denied, genuinely unregistered.
  if (!isReadOnly()) {
    registerEvaluationTools(server, deps);
    registerDiagnosticWriteTools(server, deps);
  }

  return server;
}
