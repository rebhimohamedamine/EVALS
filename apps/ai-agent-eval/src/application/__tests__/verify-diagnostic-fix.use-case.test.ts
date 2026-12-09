import { describe, expect, it } from "vitest";
import { newStepId, newTraceId, type Trace } from "../../domain/trace";
import type { DiagnosticIssue } from "../../domain/diagnostic";
import { clusterFailures } from "../evi/failure-signature";
import type { ListTracesUseCase } from "../use-cases/list-traces.use-case";
import { VerifyDiagnosticFixUseCase } from "../use-cases/verify-diagnostic-fix.use-case";

const FIX_TIME = new Date("2026-06-01T00:00:00.000Z");

function makeTrace(input: { failedTool?: string; startedAt: Date }): Trace {
  const traceId = newTraceId();
  const error = input.failedTool ? "boom: bad argument" : null;
  return {
    id: traceId,
    projectId: "proj-1",
    conversationId: `conv-${traceId}`,
    agentVersion: "1.0.0",
    modelName: "gpt-test",
    input: {},
    output: null,
    steps: input.failedTool
      ? [
          {
            id: newStepId(),
            traceId,
            parentId: null,
            sequence: 1,
            type: "tool_call",
            name: input.failedTool,
            input: {},
            output: null,
            error,
            latencyMs: 1,
            tokenUsage: null,
            metadata: { "tool.name": input.failedTool },
            artifacts: [],
            startedAt: input.startedAt,
            endedAt: input.startedAt,
          },
        ]
      : [],
    status: input.failedTool ? "failed" : "completed",
    error,
    startedAt: input.startedAt,
    endedAt: input.startedAt,
  } as unknown as Trace;
}

function issueFor(trace: Trace): DiagnosticIssue {
  const [cluster] = clusterFailures({ traces: [trace], minClusterSize: 1 });
  return { id: "issue-1", projectId: "proj-1", signatureKey: cluster!.key } as DiagnosticIssue;
}

function listing(traces: Trace[]): ListTracesUseCase {
  return { execute: async () => traces } as unknown as ListTracesUseCase;
}

const after = new Date("2026-06-02T00:00:00.000Z");
const before = new Date("2026-05-01T00:00:00.000Z");

describe("VerifyDiagnosticFixUseCase", () => {
  const issue = issueFor(makeTrace({ failedTool: "runQuery", startedAt: before }));

  it("verifies when enough traces ran and none match the signature", async () => {
    const healthy = Array.from({ length: 25 }, () => makeTrace({ startedAt: after }));
    const result = await new VerifyDiagnosticFixUseCase(listing(healthy)).execute({
      issue, since: FIX_TIME, apiKey: "k",
    });
    expect(result.verdict).toBe("verified");
  });

  it("reports still_occurring when the same failure recurs after the fix", async () => {
    const traces = [
      ...Array.from({ length: 25 }, () => makeTrace({ startedAt: after })),
      makeTrace({ failedTool: "runQuery", startedAt: after }),
    ];
    const result = await new VerifyDiagnosticFixUseCase(listing(traces)).execute({
      issue, since: FIX_TIME, apiKey: "k",
    });
    expect(result.verdict).toBe("still_occurring");
    expect(result.matchingFailures).toBe(1);
  });

  it("is insufficient_data when too few traces ran, even with zero failures", async () => {
    const result = await new VerifyDiagnosticFixUseCase(
      listing([makeTrace({ startedAt: after })]),
    ).execute({ issue, since: FIX_TIME, apiKey: "k" });
    expect(result.verdict).toBe("insufficient_data");
  });

  it("ignores unrelated failures and traces from before the fix", async () => {
    const traces = [
      ...Array.from({ length: 25 }, () => makeTrace({ startedAt: after })),
      makeTrace({ failedTool: "otherTool", startedAt: after }),
      makeTrace({ failedTool: "runQuery", startedAt: before }),
    ];
    const result = await new VerifyDiagnosticFixUseCase(listing(traces)).execute({
      issue, since: FIX_TIME, apiKey: "k",
    });
    expect(result.verdict).toBe("verified");
  });
});
