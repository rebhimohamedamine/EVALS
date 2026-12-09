import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TraceId } from "../../../domain/trace";
import { authorizeApiKeyProjectAccess } from "../../http/project-auth";
import { DEFAULT_MIN_TRACES } from "../../../application/use-cases/verify-diagnostic-fix.use-case";
import { errorContent, errorMessage, jsonContent } from "../content";
import type { McpToolDeps } from "./deps";

const sinceSchema = z
  .string()
  .datetime()
  .describe(
    "ISO timestamp of when the fix was deployed. Only traces started at or after this time count as evidence.",
  );

const minTracesSchema = z
  .number()
  .int()
  .min(1)
  .max(10_000)
  .optional()
  .describe(
    `Minimum traces that must have run since the fix before zero failures counts as verified (default ${DEFAULT_MIN_TRACES}).`,
  );

async function getAuthorizedIssue(deps: McpToolDeps, issueId: string) {
  const issue = await deps.useCases.diagnosticStore.getIssue(issueId);
  if (!issue) throw new Error(`Diagnostic issue not found: ${issueId}`);
  await authorizeApiKeyProjectAccess(deps.apiKey, issue.projectId);
  return issue;
}

function parseSince(value: string): Date {
  const since = new Date(value);
  if (since.getTime() > Date.now()) {
    throw new Error("`since` cannot be in the future.");
  }
  return since;
}

export function registerDiagnosticReadTools(
  server: McpServer,
  deps: McpToolDeps,
): void {
  server.registerTool(
    "list_diagnostic_issues",
    {
      title: "List diagnostic issues",
      description:
        "List recurring-failure issues found by diagnostic scans for a project, most recent first. Start here to find what needs fixing.",
      inputSchema: z.object({
        projectId: z.string(),
        status: z.enum(["open", "resolved"]).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    },
    async (args) => {
      try {
        await authorizeApiKeyProjectAccess(deps.apiKey, args.projectId);
        const issues = await deps.useCases.diagnosticStore.listIssues({
          projectId: args.projectId,
          status: args.status,
          limit: args.limit ?? 50,
        });
        return jsonContent({
          issues: issues.map((issue) => ({
            id: issue.id,
            title: issue.title,
            severity: issue.severity,
            status: issue.status,
            failureMode: issue.failureMode,
            occurrenceCount: issue.occurrenceCount,
            affectedSessions: issue.affectedSessions,
            firstSeenAt: issue.firstSeenAt,
            lastSeenAt: issue.lastSeenAt,
          })),
        });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "get_diagnostic_issue",
    {
      title: "Get diagnostic issue",
      description:
        "Get one diagnostic issue with its root-cause narrative, suggested fix, and the failing steps of its sample traces — the evidence needed to actually fix it.",
      inputSchema: z.object({ issueId: z.string() }),
    },
    async (args) => {
      try {
        const issue = await getAuthorizedIssue(deps, args.issueId);
        const samples = [];
        for (const traceId of issue.sampleTraceIds.slice(0, 3)) {
          try {
            const trace = await deps.useCases.getTrace.execute({
              traceId: traceId as TraceId,
              apiKey: deps.apiKey,
              projectScoped: true,
            });
            samples.push({
              id: trace.id,
              startedAt: trace.startedAt,
              agentVersion: trace.agentVersion,
              modelName: trace.modelName,
              error: trace.error,
              failingSteps: trace.steps
                .filter((step) => step.error)
                .slice(0, 5)
                .map((step) => ({
                  type: step.type,
                  name: step.name,
                  error: step.error,
                  input: step.input,
                })),
            });
          } catch {
            // Sample traces can age out of storage; skip them.
          }
        }
        return jsonContent({ issue, samples });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "verify_diagnostic_fix",
    {
      title: "Verify diagnostic fix",
      description:
        "Check whether a fix worked without changing the issue: counts failures matching the issue's signature among traces since the fix shipped. Verdicts: verified (no matches, enough traffic), still_occurring, insufficient_data (not enough traces yet).",
      inputSchema: z.object({
        issueId: z.string(),
        since: sinceSchema,
        minTraces: minTracesSchema,
      }),
    },
    async (args) => {
      try {
        const issue = await getAuthorizedIssue(deps, args.issueId);
        const verification = await deps.useCases.verifyDiagnosticFix.execute({
          issue,
          since: parseSince(args.since),
          apiKey: deps.apiKey,
          minTraces: args.minTraces,
        });
        return jsonContent({ verification });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}

export function registerDiagnosticWriteTools(
  server: McpServer,
  deps: McpToolDeps,
): void {
  server.registerTool(
    "run_diagnostic_scan",
    {
      title: "Run diagnostic scan",
      description:
        "Scan the project's last 24 hours of traces (max 200) and cluster recurring failures into issues. Existing issues are updated, new ones created.",
      inputSchema: z.object({ projectId: z.string() }),
    },
    async (args) => {
      try {
        await authorizeApiKeyProjectAccess(deps.apiKey, args.projectId);
        const result = await deps.useCases.runDiagnosticScan.execute({
          projectId: args.projectId,
          apiKey: deps.apiKey,
        });
        return jsonContent(result);
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "resolve_diagnostic_issue",
    {
      title: "Resolve diagnostic issue",
      description:
        "Mark an issue resolved ONLY if the fix is verified. Runs the same check as verify_diagnostic_fix and refuses (resolved=false) unless the verdict is `verified`; there is no override.",
      inputSchema: z.object({
        issueId: z.string(),
        since: sinceSchema,
        minTraces: minTracesSchema,
      }),
    },
    async (args) => {
      try {
        const issue = await getAuthorizedIssue(deps, args.issueId);
        const verification = await deps.useCases.verifyDiagnosticFix.execute({
          issue,
          since: parseSince(args.since),
          apiKey: deps.apiKey,
          minTraces: args.minTraces,
        });
        if (verification.verdict !== "verified") {
          return jsonContent({ resolved: false, verification });
        }
        const resolved = await deps.useCases.diagnosticStore.setIssueStatus(
          issue.id,
          "resolved",
        );
        return jsonContent({ resolved: true, verification, issue: resolved });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );

  server.registerTool(
    "reopen_diagnostic_issue",
    {
      title: "Reopen diagnostic issue",
      description:
        "Set a resolved issue back to open, e.g. when the failure came back.",
      inputSchema: z.object({ issueId: z.string() }),
    },
    async (args) => {
      try {
        const issue = await getAuthorizedIssue(deps, args.issueId);
        const reopened = await deps.useCases.diagnosticStore.setIssueStatus(
          issue.id,
          "open",
        );
        return jsonContent({ issue: reopened });
      } catch (error) {
        return errorContent(errorMessage(error));
      }
    },
  );
}
