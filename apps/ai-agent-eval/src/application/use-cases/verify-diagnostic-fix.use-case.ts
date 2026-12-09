import type { DiagnosticIssue } from "../../domain/diagnostic";
import type { Trace } from "../../domain/trace";
import type { ListTracesUseCase } from "./list-traces.use-case";
import { clusterFailures } from "../evi/failure-signature";

const PAGE_SIZE = 500;
const MAX_TRACES = 20_000;
export const DEFAULT_MIN_TRACES = 20;

export type FixVerdict = "verified" | "still_occurring" | "insufficient_data";

export type FixVerification = {
  verdict: FixVerdict;
  issueId: string;
  since: string;
  tracesChecked: number;
  minTraces: number;
  matchingFailures: number;
  sampleTraceIds: string[];
  reason: string;
};

function hasFailure(trace: Trace): boolean {
  return (
    trace.status === "failed" ||
    Boolean(trace.error) ||
    trace.steps.some((step) => step.error)
  );
}

function matchesSignature(trace: Trace, signatureKey: string): boolean {
  const [cluster] = clusterFailures({
    traces: [trace],
    minClusterSize: 1,
    limit: 1,
  });
  return cluster?.key === signatureKey;
}

/**
 * Decides whether a fix for a diagnostic issue held up: looks at every trace
 * the project produced since the fix shipped and counts failures that still
 * match the issue's signature. Zero matches only counts as verified when
 * enough traces ran, so "no traffic" is never mistaken for "fixed".
 */
export class VerifyDiagnosticFixUseCase {
  constructor(private readonly listTraces: ListTracesUseCase) {}

  async execute(input: {
    issue: DiagnosticIssue;
    since: Date;
    apiKey: string;
    minTraces?: number;
  }): Promise<FixVerification> {
    const minTraces = input.minTraces ?? DEFAULT_MIN_TRACES;
    let tracesChecked = 0;
    const matching: string[] = [];

    for (let offset = 0; offset < MAX_TRACES; offset += PAGE_SIZE) {
      const page = await this.listTraces.execute({
        apiKey: input.apiKey,
        filter: {
          projectId: input.issue.projectId,
          projectScoped: true,
          since: input.since,
          limit: PAGE_SIZE,
          offset,
        },
      });
      tracesChecked += page.length;
      for (const trace of page) {
        if (
          new Date(trace.startedAt) >= input.since &&
          hasFailure(trace) &&
          matchesSignature(trace, input.issue.signatureKey)
        ) {
          matching.push(trace.id);
        }
      }
      if (page.length < PAGE_SIZE) break;
    }

    const base = {
      issueId: input.issue.id,
      since: input.since.toISOString(),
      tracesChecked,
      minTraces,
      matchingFailures: matching.length,
      sampleTraceIds: matching.slice(0, 5),
    };

    if (matching.length > 0) {
      return {
        ...base,
        verdict: "still_occurring",
        reason: `${matching.length} matching failure(s) occurred after the fix.`,
      };
    }
    if (tracesChecked < minTraces) {
      return {
        ...base,
        verdict: "insufficient_data",
        reason: `Only ${tracesChecked} trace(s) since the fix; need at least ${minTraces} before the fix can be trusted.`,
      };
    }
    return {
      ...base,
      verdict: "verified",
      reason: `No matching failures across ${tracesChecked} trace(s) since the fix.`,
    };
  }
}
