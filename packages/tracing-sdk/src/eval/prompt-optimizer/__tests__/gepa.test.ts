import { describe, expect, it, vi } from "vitest";
import { GEPA } from "../algorithms/gepa";
import { Prompt } from "../prompt";
import type { Scorer } from "../scorer";
import type { Rewriter } from "../rewriter";
import type {
  CandidateEvalScore,
  Golden,
  RunnerStatusEvent,
  ScorePromptResult,
  ScorerDiagnosis,
} from "../types";
import type { PromptConfiguration } from "../prompt-configuration";

function rows(values: number[]): CandidateEvalScore[] {
  return values.map((aggregate, index) => ({
    goldenId: `g${index}`,
    goldenIndex: index,
    input: `input-${index}`,
    expectedOutput: `gt-${index}`,
    actualOutput: "out",
    scoresByMetric: { m: aggregate },
    aggregate,
    metrics: [
      {
        name: "m",
        category: "custom",
        score: aggregate,
        passed: aggregate >= 0.8,
      },
    ],
  }));
}

function makeScorer(script: {
  /** configuration.id → score vector for the goldens passed in */
  byConfig?: Record<string, number[]>;
  /** Fallback: respond based on prompt text marker */
  byPromptText?: (text: string) => number[];
}) {
  const scorePrompt = vi.fn(
    async (
      candidateId: string,
      prompt: Prompt,
      goldens: Golden[],
    ): Promise<ScorePromptResult> => {
      const vector =
        script.byConfig?.[candidateId] ??
        script.byPromptText?.(prompt.toText()) ??
        goldens.map(() => 0.5);
      const sliced = vector.slice(0, goldens.length);
      while (sliced.length < goldens.length) sliced.push(0.5);
      const scores = rows(sliced);
      return {
        candidateId,
        scores,
        aggregate: scores.reduce((s, r) => s + r.aggregate, 0) / scores.length,
      };
    },
  );

  const scorePareto = vi.fn(
    async (cfg: PromptConfiguration, dPareto: Golden[]) => {
      const result = await scorePrompt(
        cfg.id,
        cfg.prompts["__module__"]!,
        dPareto,
      );
      return result.scores.map((s) => s.aggregate);
    },
  );

  const scoreMinibatch = vi.fn(
    async (cfg: PromptConfiguration, minibatch: Golden[]) => {
      const result = await scorePrompt(
        cfg.id,
        cfg.prompts["__module__"]!,
        minibatch,
      );
      return result.aggregate;
    },
  );

  const getMinibatchFeedback = vi.fn(
    async (): Promise<ScorerDiagnosis> => ({
      failures: "weak format",
      successes: "ok tone",
      analysis: "Make the output format stricter.",
      results: [],
    }),
  );

  return {
    scorePrompt,
    scorePareto,
    scoreMinibatch,
    getMinibatchFeedback,
  } as unknown as Scorer;
}

function makeRewriter(mutatedTexts: string[]) {
  let i = 0;
  return {
    rewriteFromDiagnosis: vi.fn(async (prompt: Prompt) => {
      const next =
        mutatedTexts[Math.min(i, mutatedTexts.length - 1)] ??
        `${prompt.toText()}+mut`;
      i += 1;
      return new Prompt({ textTemplate: next });
    }),
    rewrite: vi.fn(),
  } as unknown as Rewriter;
}

const goldens: Golden[] = [
  { id: "g0", input: "a", groundTruth: "A" },
  { id: "g1", input: "b", groundTruth: "B" },
  { id: "g2", input: "c", groundTruth: "C" },
];

describe("GEPA (DeepEval-faithful)", () => {
  it("requires at least 2 goldens", async () => {
    const gepa = new GEPA({ iterations: 1, seed: 1 });
    gepa.scorer = makeScorer({});
    gepa._rewriter = makeRewriter(["x"]);
    await expect(
      gepa.execute(new Prompt({ textTemplate: "base" }), [goldens[0]!]),
    ).rejects.toThrow(/at least 2 goldens/);
  });

  it("accepts a child that improves minibatch and is non-dominated on D_pareto", async () => {
    // With seed=1, paretoSize=2 → 2 pareto / 1 feedback.
    // Root scores mediocre; child beats on all pareto dims.
    const scorer = makeScorer({
      byPromptText: (text) => {
        if (text.includes("child-best")) return [0.9, 0.9, 0.9];
        return [0.4, 0.4, 0.4];
      },
    });
    const events: RunnerStatusEvent[] = [];
    const gepa = new GEPA({
      iterations: 3,
      paretoSize: 2,
      minibatchSize: 1,
      patience: 3,
      seed: 1,
    });
    gepa.scorer = scorer;
    gepa._rewriter = makeRewriter(["child-best"]);
    gepa.statusCallback = (event) => events.push(event);

    const result = await gepa.execute(
      new Prompt({ textTemplate: "base" }),
      goldens,
    );

    expect(events[0]).toMatchObject({ type: "start", algorithm: "GEPA" });
    expect(events.some((e) => e.type === "accepted")).toBe(true);
    expect(result.report.paretoScores).toBeDefined();
    expect(
      Object.keys(result.report.paretoScores!).length,
    ).toBeGreaterThanOrEqual(1);
    expect(result.report.bestId).toBeTruthy();
    expect(events.at(-1)?.type).toBe("done");
  });

  it("skips children that do not improve the minibatch score", async () => {
    const scorer = makeScorer({
      byPromptText: () => [0.5, 0.5, 0.5],
    });
    // Force minibatch: child always equals parent → skip
    (scorer.scoreMinibatch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(0.5) // parent
      .mockResolvedValue(0.4); // child worse

    const events: RunnerStatusEvent[] = [];
    const gepa = new GEPA({
      iterations: 2,
      paretoSize: 1,
      minibatchSize: 1,
      patience: 5,
      seed: 2,
    });
    gepa.scorer = scorer;
    gepa._rewriter = makeRewriter(["mut-a", "mut-b"]);
    gepa.statusCallback = (event) => events.push(event);

    await gepa.execute(new Prompt({ textTemplate: "base" }), goldens);

    expect(events.some((e) => e.type === "skipped")).toBe(true);
    expect(events.some((e) => e.type === "accepted")).toBe(false);
  });

  it("early-stops after patience consecutive Pareto rejections", async () => {
    const scorer = makeScorer({
      byPromptText: (text) => {
        // Children are dominated by root on every dim
        if (text === "base") return [0.9, 0.9, 0.9];
        return [0.1, 0.1, 0.1];
      },
    });
    // Parent mb 0.2, child mb 0.9 so Gate A passes; Gate B fails (dominated)
    (scorer.scoreMinibatch as ReturnType<typeof vi.fn>).mockImplementation(
      async (cfg: PromptConfiguration) =>
        cfg.prompts["__module__"]!.toText() === "base" ? 0.2 : 0.9,
    );

    const events: RunnerStatusEvent[] = [];
    const gepa = new GEPA({
      iterations: 10,
      paretoSize: 2,
      minibatchSize: 1,
      patience: 2,
      seed: 3,
    });
    gepa.scorer = scorer;
    gepa._rewriter = makeRewriter(["c1", "c2", "c3", "c4"]);
    gepa.statusCallback = (event) => events.push(event);

    await gepa.execute(new Prompt({ textTemplate: "base" }), goldens);

    expect(
      events.some((e) => e.type === "phase" && e.phase === "early_stop"),
    ).toBe(true);
    expect(
      events.filter((e) => e.type === "rejected").length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("records paretoScores and parents on the report", async () => {
    const scorer = makeScorer({
      byPromptText: (text) =>
        text.includes("better") ? [0.95, 0.95] : [0.3, 0.3],
    });
    const gepa = new GEPA({
      iterations: 2,
      paretoSize: 2,
      minibatchSize: 1,
      seed: 4,
    });
    gepa.scorer = scorer;
    gepa._rewriter = makeRewriter(["better-prompt"]);

    const { report } = await gepa.execute(
      new Prompt({ textTemplate: "base" }),
      goldens.slice(0, 2),
    );

    expect(report.parents["candidate-0"]).toBeNull();
    expect(Object.keys(report.paretoScores ?? {}).length).toBeGreaterThan(0);
    expect(report.algorithm).toBe("GEPA");
  });
});
