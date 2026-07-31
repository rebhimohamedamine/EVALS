import { describe, expect, it, vi } from "vitest";
import { GEPA, keepParetoLikeTopK, type PoolItem } from "../algorithms/gepa";
import { Prompt } from "../prompt";
import type { Scorer } from "../scorer";
import type { Rewriter } from "../rewriter";
import type { CandidateEvalScore, Golden, RunnerStatusEvent, ScorePromptResult } from "../types";

function candidateScore(perGoldenAggregates: number[]): ScorePromptResult["scores"] {
  return perGoldenAggregates.map<CandidateEvalScore>((value, index) => ({
    goldenId: `g${index}`,
    goldenIndex: index,
    input: `input-${index}`,
    actualOutput: "output",
    scoresByMetric: { overall: value },
    aggregate: value,
    metrics: [],
  }));
}

function fakeScorer(results: Record<string, { aggregate: number; perGolden: number[] }>) {
  const scorePrompt = vi.fn(async (candidateId: string): Promise<ScorePromptResult> => {
    const entry = results[candidateId];
    if (!entry) throw new Error(`no scripted result for ${candidateId}`);
    return {
      candidateId,
      scores: candidateScore(entry.perGolden),
      aggregate: entry.aggregate,
    };
  });
  return { scorePrompt } as unknown as Scorer;
}

function fakeRewriter() {
  let counter = 0;
  const rewrite = vi.fn(async (prompt: Prompt) => {
    counter += 1;
    return prompt.cloneWithText(`${prompt.toText()}+mut${counter}`);
  });
  return { rewrite } as unknown as Rewriter;
}

const goldens: Golden[] = [{ id: "g0", input: "input-0", groundTruth: "gt-0" }];
const basePrompt = new Prompt({ textTemplate: "base" });

function configure(gepa: GEPA, scorer: Scorer, rewriter: Rewriter) {
  gepa.scorer = scorer;
  gepa._rewriter = rewriter;
  return gepa;
}

describe("GEPA.execute — event stream and acceptance logic", () => {
  it("emits start, evaluates candidate-0, then accepted/tie/score events per iteration and a final done event", async () => {
    const scorer = fakeScorer({
      "candidate-0": { aggregate: 0.5, perGolden: [0.5] },
      "candidate-1": { aggregate: 0.6, perGolden: [0.6] }, // improves -> accepted
      "candidate-2": { aggregate: 0.6, perGolden: [0.6] }, // ties best -> tie
      "candidate-3": { aggregate: 0.55, perGolden: [0.55] }, // strictly worse, not a tie -> rejected
    });
    const events: RunnerStatusEvent[] = [];
    const gepa = configure(
      new GEPA({ iterations: 3, poolSize: 10 }),
      scorer,
      fakeRewriter(),
    );
    gepa.statusCallback = (event) => events.push(event);

    const result = await gepa.execute(basePrompt, goldens);

    expect(events[0]).toMatchObject({ type: "start", algorithm: "GEPA" });
    expect(events).toContainEqual({ type: "score", candidateId: "candidate-0", aggregate: 0.5 });
    expect(events).toContainEqual({ type: "score", candidateId: "candidate-1", aggregate: 0.6 });
    expect(events).toContainEqual({
      type: "accepted",
      beforeId: "candidate-0",
      afterId: "candidate-1",
      delta: expect.closeTo(0.1, 10),
    });
    expect(events).toContainEqual({ type: "tie", candidateId: "candidate-2", score: 0.6 });
    // candidate-3 is strictly worse than best (0.55 < 0.6) and the delta's absolute value
    // exceeds improvementThreshold, so it matches neither "accepted" nor "tie" — it gets
    // a "rejected" event instead, so every evaluated candidate has exactly one outcome.
    expect(events.filter((e) => "candidateId" in e && e.candidateId === "candidate-3")).toEqual([
      { type: "score", candidateId: "candidate-3", aggregate: 0.55 },
      {
        type: "rejected",
        candidateId: "candidate-3",
        bestId: "candidate-1",
        delta: expect.closeTo(-0.05, 10),
      },
    ]);
    expect(events.at(-1)).toEqual({ type: "done", bestId: "candidate-1", bestScore: 0.6 });
    expect(result.report.bestId).toBe("candidate-1");
    expect(result.bestPrompt.toText()).toBe("base+mut1");
  });

  it("scores candidate-0 with the original prompt before any mutation is attempted", async () => {
    const scorer = fakeScorer({
      "candidate-0": { aggregate: 0.5, perGolden: [0.5] },
      "candidate-1": { aggregate: 0.4, perGolden: [0.4] },
    });
    const rewriter = fakeRewriter();
    const gepa = configure(new GEPA({ iterations: 1, poolSize: 5 }), scorer, rewriter);

    await gepa.execute(basePrompt, goldens);

    expect(scorer.scorePrompt).toHaveBeenNthCalledWith(1, "candidate-0", basePrompt, goldens);
    expect(rewriter.rewrite).toHaveBeenCalledWith(
      basePrompt,
      "Mutate candidate candidate-0. Focus on examples where score is weakest and keep the output format strict.",
    );
  });

  it("the first mutation's parent is always candidate-0, since the pool starts as a singleton regardless of the RNG seed", async () => {
    const scorer = fakeScorer({
      "candidate-0": { aggregate: 0.5, perGolden: [0.5] },
      "candidate-1": { aggregate: 0.4, perGolden: [0.4] },
    });
    const gepa = configure(
      new GEPA({ iterations: 1, poolSize: 1, seed: 999 }),
      scorer,
      fakeRewriter(),
    );

    const result = await gepa.execute(basePrompt, goldens);

    expect(result.report.parents["candidate-1"]).toBe("candidate-0");
  });

  it("emits an error event and rethrows when the scorer fails for a candidate", async () => {
    const scorePrompt = vi
      .fn()
      .mockResolvedValueOnce({
        candidateId: "candidate-0",
        scores: candidateScore([0.5]),
        aggregate: 0.5,
      })
      .mockRejectedValueOnce(new Error("scoring backend unavailable"));
    const scorer = { scorePrompt } as unknown as Scorer;
    const events: RunnerStatusEvent[] = [];
    const gepa = configure(new GEPA({ iterations: 1 }), scorer, fakeRewriter());
    gepa.statusCallback = (event) => events.push(event);

    await expect(gepa.execute(basePrompt, goldens)).rejects.toThrow(
      "scoring backend unavailable",
    );
    expect(events).toContainEqual({
      type: "error",
      candidateId: "candidate-1",
      message: "scoring backend unavailable",
    });
  });
});

describe("GEPA.execute — pool/report bookkeeping", () => {
  it("records full lineage, per-candidate prompts, and accepted-iteration deltas in the report", async () => {
    const scorer = fakeScorer({
      "candidate-0": { aggregate: 0.5, perGolden: [0.5] },
      "candidate-1": { aggregate: 0.7, perGolden: [0.7] },
    });
    const gepa = configure(new GEPA({ iterations: 1, poolSize: 5 }), scorer, fakeRewriter());

    const result = await gepa.execute(basePrompt, goldens);
    const { report } = result;

    expect(report.parents).toEqual({ "candidate-0": null, "candidate-1": "candidate-0" });
    expect(report.prompts["candidate-0"]).toEqual({ textTemplate: "base" });
    expect(report.prompts["candidate-1"]).toEqual({ textTemplate: "base+mut1" });
    expect(report.acceptedIterations).toEqual([
      { iteration: 1, beforeId: "candidate-0", afterId: "candidate-1", beforeScore: 0.5, afterScore: 0.7, delta: expect.closeTo(0.2, 10) },
    ]);
    expect(report.scores["candidate-0"]).toHaveLength(1);
    expect(report.scores["candidate-1"]).toHaveLength(1);
  });

  it("defaults to 8 iterations (9 total evaluations) when no config is given", async () => {
    const results: Record<string, { aggregate: number; perGolden: number[] }> = {
      "candidate-0": { aggregate: 0.5, perGolden: [0.5] },
    };
    for (let i = 1; i <= 8; i += 1) {
      results[`candidate-${i}`] = { aggregate: 0.5, perGolden: [0.5] };
    }
    const scorer = fakeScorer(results);
    const gepa = configure(new GEPA(), scorer, fakeRewriter());

    await gepa.execute(basePrompt, goldens);

    expect(scorer.scorePrompt).toHaveBeenCalledTimes(9);
  });

  it("keeps a per-golden specialist in the pool via the real Pareto frontier, so it remains available as a future mutation parent even after it drops below the raw-aggregate cut", async () => {
    // Two goldens, poolSize=2, seed=1 (deterministic RNG traced by hand below).
    //
    // After iteration 1, pool = [candidate-1 (0.6), candidate-0 (0.5)].
    // Iteration 2 creates candidate-2 (0.58, perGolden [0.86, 0.3]) — 2nd by
    // raw aggregate, but candidate-0 (perGolden [0.5, 0.5]) is on the Pareto
    // frontier alongside candidate-1: candidate-1 dominates candidate-2
    // (0.9>=0.86, 0.3>=0.3, strictly better at index 0), but neither
    // candidate-1 nor candidate-2 dominates candidate-0 (both score lower
    // than candidate-0 at golden index 1: 0.3 < 0.5). So the frontier is
    // exactly {candidate-1, candidate-0}, which already fills poolSize=2 —
    // candidate-2 is excluded, and candidate-0 survives into the pool.
    const scorer = fakeScorer({
      "candidate-0": { aggregate: 0.5, perGolden: [0.5, 0.5] },
      "candidate-1": { aggregate: 0.6, perGolden: [0.9, 0.3] }, // accepted best
      "candidate-2": { aggregate: 0.58, perGolden: [0.86, 0.3] }, // dominated by candidate-1, excluded
      "candidate-3": { aggregate: 0.3, perGolden: [0.3, 0.3] }, // filler so iteration 3 has something to evaluate
    });
    const twoGoldens: Golden[] = [
      { id: "g0", input: "input-0", groundTruth: "gt-0" },
      { id: "g1", input: "input-1", groundTruth: "gt-1" },
    ];
    const gepa = configure(new GEPA({ iterations: 3, poolSize: 2, seed: 1 }), scorer, fakeRewriter());

    const result = await gepa.execute(basePrompt, twoGoldens);

    // Traced RNG (seed=1): iteration-2's parent is candidate-1 (pool length 2,
    // second next() value picks index 0). Iteration-3's pool is now
    // [candidate-1, candidate-0] (candidate-2 excluded by the frontier), and
    // the third next() value picks index 1 — candidate-0. Before the fix,
    // candidate-0 would have been evicted and candidate-2 picked instead.
    expect(result.report.parents["candidate-2"]).toBe("candidate-1");
    expect(result.report.parents["candidate-3"]).toBe("candidate-0");
  });
});

function poolItem(id: string, aggregate: number, perGolden: number[]): PoolItem {
  return {
    id,
    prompt: new Prompt({ textTemplate: id }),
    aggregate,
    scores: candidateScore(perGolden).map((score, index) => ({ ...score, goldenIndex: index })),
  };
}

describe("keepParetoLikeTopK", () => {
  it("returns the whole frontier when it fits exactly within the cap", () => {
    // candidate-0 and candidate-1 are mutually non-dominated (each wins on one axis).
    const a = poolItem("a", 0.6, [0.9, 0.3]);
    const b = poolItem("b", 0.5, [0.3, 0.9]);

    const pool = keepParetoLikeTopK([a, b], 2);

    expect(pool.map((item) => item.id).sort()).toEqual(["a", "b"]);
  });

  it("fills remaining slots by aggregate when the frontier is smaller than the cap", () => {
    const best = poolItem("best", 0.9, [0.9, 0.9]); // dominates everyone
    const mid = poolItem("mid", 0.5, [0.5, 0.5]);
    const worst = poolItem("worst", 0.2, [0.2, 0.2]);

    // Frontier is just {best}; poolSize=2 needs one more slot, filled by aggregate.
    const pool = keepParetoLikeTopK([best, mid, worst], 2);

    expect(pool.map((item) => item.id)).toEqual(["best", "mid"]);
  });

  it("cuts the frontier down by aggregate when it is larger than the cap", () => {
    // Three mutually non-dominated candidates (each best on a different axis).
    const x = poolItem("x", 0.7, [0.9, 0.3, 0.3]);
    const y = poolItem("y", 0.6, [0.3, 0.9, 0.3]);
    const z = poolItem("z", 0.5, [0.3, 0.3, 0.9]);

    const pool = keepParetoLikeTopK([x, y, z], 2);

    expect(pool.map((item) => item.id)).toEqual(["x", "y"]);
  });

  it("excludes a candidate dominated on every golden index by a single other candidate, regardless of its own aggregate rank", () => {
    const dominator = poolItem("dominator", 0.6, [0.9, 0.6]);
    const dominated = poolItem("dominated", 0.55, [0.8, 0.5]); // worse at both indices than dominator
    const specialist = poolItem("specialist", 0.4, [0.2, 0.95]); // wins index 1 against both

    const pool = keepParetoLikeTopK([dominator, dominated, specialist], 2);

    expect(pool.map((item) => item.id).sort()).toEqual(["dominator", "specialist"]);
  });

  it("keeps candidates with identical per-golden scores as mutually non-dominating (a tie is not a dominance)", () => {
    const a = poolItem("a", 0.5, [0.5, 0.5]);
    const b = poolItem("b", 0.5, [0.5, 0.5]);

    const pool = keepParetoLikeTopK([a, b], 5);

    expect(pool.map((item) => item.id).sort()).toEqual(["a", "b"]);
  });

  it("with a single golden index, behaves like plain top-K by aggregate (dominance collapses to a total order)", () => {
    const a = poolItem("a", 0.9, [0.9]);
    const b = poolItem("b", 0.5, [0.5]);
    const c = poolItem("c", 0.2, [0.2]);

    const pool = keepParetoLikeTopK([a, b, c], 2);

    expect(pool.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("never returns more than topK items even when the frontier plus fill-ins would exceed it", () => {
    const a = poolItem("a", 0.9, [0.9, 0.1]);
    const b = poolItem("b", 0.8, [0.1, 0.9]);
    const c = poolItem("c", 0.3, [0.3, 0.3]);

    const pool = keepParetoLikeTopK([a, b, c], 1);

    expect(pool).toHaveLength(1);
  });
});
