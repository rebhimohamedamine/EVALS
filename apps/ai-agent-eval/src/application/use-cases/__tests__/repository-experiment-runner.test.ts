import { describe, expect, it } from "vitest";
import type { RepositoryExperimentResult } from "../../../domain/repository-experiments";
import { resolveRuntimeCommand } from "../../../infrastructure/runtime/process-variant-runtime.executor";
import { aggregateRepetitions } from "../execute-repository-experiment-run-v2.use-case";

function result(input: {
  totalTokens: number | null;
  latencyMs: number;
  score: number;
}): RepositoryExperimentResult {
  return {
    summary: {
      total: 1,
      passed: input.score >= 0.8 ? 1 : 0,
      failed: input.score >= 0.8 ? 0 : 1,
      avgScore: input.score,
      totalTokens: input.totalTokens,
    },
    cases: [
      {
        id: "case-1",
        score: input.score,
        passed: input.score >= 0.8,
        latencyMs: input.latencyMs,
        tokens: {
          prompt:
            input.totalTokens === null ? null : input.totalTokens - 10,
          completion: input.totalTokens === null ? null : 10,
          total: input.totalTokens,
          source: input.totalTokens === null ? "missing" : "provider",
        },
      },
    ],
  };
}

describe("repository experiment runner", () => {
  it("aggregates repetitions with median operational metrics", () => {
    const aggregated = aggregateRepetitions([
      result({ totalTokens: 100, latencyMs: 1000, score: 1 }),
      result({ totalTokens: 300, latencyMs: 3000, score: 0.5 }),
      result({ totalTokens: 200, latencyMs: 2000, score: 1 }),
    ]);

    expect(aggregated.cases[0]?.tokens?.total).toBe(200);
    expect(aggregated.cases[0]?.latencyMs).toBe(2000);
    expect(aggregated.cases[0]?.score).toBeCloseTo(5 / 6);
    expect(aggregated.summary.totalTokens).toBe(200);
  });

  it("preserves missing token usage instead of coercing it to zero", () => {
    const aggregated = aggregateRepetitions([
      result({ totalTokens: null, latencyMs: 1000, score: 1 }),
      result({ totalTokens: null, latencyMs: 1200, score: 1 }),
    ]);

    expect(aggregated.summary.totalTokens).toBeNull();
    expect(aggregated.cases[0]?.tokens?.source).toBe("missing");
  });

  it("keeps runtime commands inside their execution root", () => {
    const command = resolveRuntimeCommand("C:\\repo\\worktree", {
      command: "pnpm install --frozen-lockfile",
      workingDirectory: "apps/server",
    });

    expect(command.command).toBe(
      "corepack pnpm install --frozen-lockfile",
    );
    expect(command.cwd).toContain("worktree");
    expect(() =>
      resolveRuntimeCommand("C:\\repo\\worktree", {
        command: "echo unsafe",
        workingDirectory: "..\\..",
      }),
    ).toThrow("escapes execution root");
  });
});
