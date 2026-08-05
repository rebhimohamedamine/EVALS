import { describe, expect, it } from "vitest";
import type {
  RepositoryExperimentDefinition,
  RepositoryExperimentResult,
} from "../../../domain/repository-experiments";
import { resolveRuntimeCommand } from "../../../infrastructure/runtime/process-variant-runtime.executor";
import { aggregateRepetitions } from "../execute-repository-experiment-run-v2.use-case";
import { compareExperimentResults } from "../execute-repository-experiment-run.use-case";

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
  it("reports significant token reduction with unchanged quality", () => {
    const cases = Array.from({ length: 30 }, (_, index) => ({
      id: `case-${index}`,
      score: 0.9,
      passed: true,
      latencyMs: 100,
      tokens: {
        prompt: 180,
        completion: 20,
        total: 200,
        source: "provider" as const,
      },
    }));
    const baseline: RepositoryExperimentResult = {
      summary: {
        total: cases.length,
        passed: cases.length,
        failed: 0,
        avgScore: 0.9,
        totalTokens: 6000,
      },
      cases,
    };
    const candidate: RepositoryExperimentResult = {
      summary: {
        total: cases.length,
        passed: cases.length,
        failed: 0,
        avgScore: 0.9,
        totalTokens: 3000,
      },
      cases: cases.map((item) => ({
        ...item,
        tokens: {
          prompt: 80,
          completion: 20,
          total: 100,
          source: "provider" as const,
        },
      })),
    };
    const experiment = {
      primaryMetric: {
        name: "total_tokens",
        direction: "lower_is_better",
      },
      metrics: ["avg_score", "success_rate"],
      guardrails: [],
    } as RepositoryExperimentDefinition;

    const output = compareExperimentResults({
      experiment,
      baseline,
      candidate,
    });

    expect(output.comparison.stats?.primaryMetric).toMatchObject({
      metric: "total_tokens",
      nPaired: 30,
      significant: true,
      direction: "improved",
      meanDelta: -100,
    });
    expect(output.comparison.stats?.primaryMetric.bootstrapCI?.hi).toBeLessThan(
      0,
    );
    expect(output.comparison.stats?.quality).toMatchObject({
      nPaired: 30,
      significant: false,
      direction: "inconclusive",
      meanDelta: 0,
    });
    expect(output.comparison.conclusion).toContain(
      "total_tokens improved significantly",
    );
    expect(output.comparison.conclusion).toContain(
      "Quality is statistically unchanged",
    );
  });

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
