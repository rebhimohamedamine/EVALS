import { describe, expect, it, vi } from "vitest";
import { MIPROv2 } from "../algorithms/mipro-v2";
import { Prompt } from "../prompt";
import type { Scorer } from "../scorer";
import type { Rewriter } from "../rewriter";
import type { CandidateEvalScore, Golden, RunnerStatusEvent, ScorePromptResult } from "../types";

function fakeScorer(aggregateByCandidateId: Record<string, number>) {
  const scorePrompt = vi.fn(async (candidateId: string): Promise<ScorePromptResult> => {
    const aggregate = aggregateByCandidateId[candidateId];
    if (aggregate === undefined) throw new Error(`no scripted aggregate for ${candidateId}`);
    const score: CandidateEvalScore = {
      goldenId: "g0",
      goldenIndex: 0,
      input: "input-0",
      actualOutput: "output",
      scoresByMetric: { overall: aggregate },
      aggregate,
      metrics: [],
    };
    return { candidateId, scores: [score], aggregate };
  });
  return { scorePrompt } as unknown as Scorer;
}

function fakeRewriter(instructions: string[] = ["instruction-A"]) {
  const propose = vi.fn(async () => instructions);
  const rewrite = vi.fn();
  return { propose, rewrite } as unknown as Rewriter;
}

function configure(mipro: MIPROv2, scorer: Scorer, rewriter: Rewriter) {
  mipro.scorer = scorer;
  mipro._rewriter = rewriter;
  return mipro;
}

const oneGolden: Golden[] = [{ id: "g0", input: "input-0", groundTruth: "gt-0" }];
const basePrompt = new Prompt({ textTemplate: "base instructions" });

describe("MIPROv2.execute — phases and instruction proposal", () => {
  it("emits phase events in order: instruction_proposal, demo_bootstrap, search — after scoring the baseline", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const rewriter = fakeRewriter();
    const events: RunnerStatusEvent[] = [];
    const mipro = configure(new MIPROv2({ numInstructions: 2, numTrials: 1 }), scorer, rewriter);
    mipro.statusCallback = (event) => events.push(event);

    await mipro.execute(basePrompt, oneGolden);

    const types = events.map((e) => ("phase" in e ? `${e.type}:${e.phase}` : e.type));
    expect(types).toEqual([
      "start",
      "score", // candidate-0 baseline
      "phase:instruction_proposal",
      "phase:demo_bootstrap",
      "phase:search",
      "score", // candidate-1 trial
      "rejected", // candidate-1 (0.4) is strictly worse than baseline (0.5), not a tie
      "done",
    ]);
  });

  it("delegates to the injected rewriter's propose() with count = config.numInstructions and the original prompt", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.5 });
    const rewriter = fakeRewriter();
    const mipro = configure(new MIPROv2({ numInstructions: 3, numTrials: 1 }), scorer, rewriter);

    await mipro.execute(basePrompt, oneGolden);

    expect(rewriter.propose).toHaveBeenCalledWith(3, expect.any(String), basePrompt);
  });

  it("scores candidate-0 with the untouched original prompt before any instruction proposal happens", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const rewriter = fakeRewriter();
    const mipro = configure(new MIPROv2({ numTrials: 1 }), scorer, rewriter);

    await mipro.execute(basePrompt, oneGolden);

    expect(scorer.scorePrompt).toHaveBeenNthCalledWith(1, "candidate-0", basePrompt, oneGolden);
  });
});

describe("MIPROv2.execute — search phase acceptance and lineage", () => {
  it("accepts a trial only when its aggregate beats best by more than 0.0001, and emits tie for near-equal scores", async () => {
    const scorer = fakeScorer({
      "candidate-0": 0.5,
      "candidate-1": 0.6, // improves -> accepted
      "candidate-2": 0.6, // ties best -> tie
      "candidate-3": 0.55, // strictly worse, not a tie -> silent
    });
    const events: RunnerStatusEvent[] = [];
    const mipro = configure(new MIPROv2({ numTrials: 3, numInstructions: 1 }), scorer, fakeRewriter());
    mipro.statusCallback = (event) => events.push(event);

    const result = await mipro.execute(basePrompt, oneGolden);

    expect(events).toContainEqual({
      type: "accepted",
      beforeId: "candidate-0",
      afterId: "candidate-1",
      delta: expect.closeTo(0.1, 10),
    });
    expect(events).toContainEqual({ type: "tie", candidateId: "candidate-2", score: 0.6 });
    // candidate-3 is strictly worse than best and not a tie -> gets a "rejected" event.
    expect(events.filter((e) => "candidateId" in e && e.candidateId === "candidate-3")).toEqual([
      { type: "score", candidateId: "candidate-3", aggregate: 0.55 },
      {
        type: "rejected",
        candidateId: "candidate-3",
        bestId: "candidate-1",
        delta: expect.closeTo(-0.05, 10),
      },
    ]);
    expect(result.report.bestId).toBe("candidate-1");
    expect(events.at(-1)).toEqual({ type: "done", bestId: "candidate-1", bestScore: 0.6 });
  });

  it("each trial's parent is whichever candidate was best at the time it was built, not always candidate-0 — real hill-climbing lineage, like GEPA", async () => {
    const scorer = fakeScorer({
      "candidate-0": 0.5,
      "candidate-1": 0.9, // beats baseline -> becomes best
      "candidate-2": 0.4, // worse than the new best (0.9) -> rejected, best stays candidate-1
      "candidate-3": 0.3, // worse than best (0.9) -> rejected, best still candidate-1
    });
    const mipro = configure(new MIPROv2({ numTrials: 3, numInstructions: 1 }), scorer, fakeRewriter());

    const result = await mipro.execute(basePrompt, oneGolden);

    expect(result.report.parents).toEqual({
      "candidate-0": null,
      "candidate-1": "candidate-0", // built from the baseline, the only candidate so far
      "candidate-2": "candidate-1", // candidate-1 had already become best by trial 2
      "candidate-3": "candidate-1", // candidate-2 was rejected, so best is still candidate-1
    });
  });

  it("builds each candidate's prompt from the current best's prompt text, not always the original baseline", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.9, "candidate-2": 0.4 });
    const rewriter = fakeRewriter(["extra instruction"]);
    const mipro = configure(new MIPROv2({ numTrials: 2, numInstructions: 1 }), scorer, rewriter);

    await mipro.execute(basePrompt, oneGolden);

    const calls = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock.calls;
    const candidate1Prompt = calls[1]![1] as Prompt;
    const candidate2Prompt = calls[2]![1] as Prompt;

    // candidate-1 is built from the original baseline (best == candidate-0 at trial 1).
    expect(candidate1Prompt.toText()).toContain("base instructions");
    // candidate-1 was accepted as the new best, so candidate-2 is built on TOP of
    // candidate-1's full text, not the original baseline in isolation.
    expect(candidate2Prompt.toText()).toContain(candidate1Prompt.toText());
  });

  it("propagates an error and emits an error event when the scorer rejects for a trial candidate", async () => {
    const scorePrompt = vi
      .fn()
      .mockResolvedValueOnce({
        candidateId: "candidate-0",
        scores: [],
        aggregate: 0.5,
      })
      .mockRejectedValueOnce(new Error("scoring backend unavailable"));
    const scorer = { scorePrompt } as unknown as Scorer;
    const events: RunnerStatusEvent[] = [];
    const mipro = configure(new MIPROv2({ numTrials: 1, numInstructions: 1 }), scorer, fakeRewriter());
    mipro.statusCallback = (event) => events.push(event);

    await expect(mipro.execute(basePrompt, oneGolden)).rejects.toThrow(
      "scoring backend unavailable",
    );
    expect(events).toContainEqual({
      type: "error",
      candidateId: "candidate-1",
      message: "scoring backend unavailable",
    });
  });
});

describe("MIPROv2 — buildPrompt (candidate prompt assembly)", () => {
  it("appends the instruction and the original base prompt text — it does not replace the base prompt", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const rewriter = fakeRewriter(["Be extremely precise."]);
    const mipro = configure(
      new MIPROv2({ numTrials: 1, numInstructions: 1, demosPerCandidate: 0 }),
      scorer,
      rewriter,
    );

    await mipro.execute(basePrompt, oneGolden);

    const [, candidatePrompt] = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock.calls[1]!;
    expect(candidatePrompt.toText()).toBe(
      "Be extremely precise.\nBase prompt:\nbase instructions",
    );
  });

  it("inserts an Examples: block built from the goldens when demosPerCandidate > 0", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const rewriter = fakeRewriter(["Be extremely precise."]);
    const mipro = configure(
      new MIPROv2({ numTrials: 1, numInstructions: 1, demosPerCandidate: 1 }),
      scorer,
      rewriter,
    );

    await mipro.execute(basePrompt, oneGolden);

    const [, candidatePrompt] = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock.calls[1]!;
    expect(candidatePrompt.toText()).toBe(
      "Be extremely precise.\n\nExamples:\nInput: input-0\nOutput: gt-0\n\n" +
        "Now solve the next input using the same output format.\nBase prompt:\nbase instructions",
    );
  });

  it("never includes an Examples: section when demosPerCandidate is 0 (the default)", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const rewriter = fakeRewriter(["Be extremely precise."]);
    const mipro = configure(new MIPROv2({ numTrials: 1, numInstructions: 1 }), scorer, rewriter);

    await mipro.execute(basePrompt, oneGolden);

    const [, candidatePrompt] = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock.calls[1]!;
    expect(candidatePrompt.toText()).not.toContain("Examples:");
  });
});

describe("MIPROv2 — demo/eval pool split (issue 4 fix)", () => {
  const fiveGoldens: Golden[] = ["1", "2", "3", "4", "5"].map((id) => ({
    id,
    input: `input-${id}`,
    groundTruth: `gt-${id}`,
  }));

  it("scores the baseline and every trial against the same held-out eval pool, which excludes every golden used as a demo", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.6 });
    const rewriter = fakeRewriter(["Be precise."]);
    const mipro = configure(
      new MIPROv2({ numTrials: 1, numInstructions: 1, demosPerCandidate: 1 }),
      scorer,
      rewriter,
    );

    await mipro.execute(basePrompt, fiveGoldens);

    const calls = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock.calls;
    const baselineGoldens = calls[0]![2] as Golden[];
    const [, candidatePrompt, trialGoldens] = calls[1]!;

    // Baseline and the trial are scored against the exact same eval pool, so
    // their aggregates are comparable (same denominator).
    expect(trialGoldens).toBe(baselineGoldens);

    // demosPerCandidate=1 with 5 goldens reserves 2 for demos, leaving 3 for eval.
    expect(baselineGoldens).toHaveLength(3);

    const evalGroundTruths = new Set(baselineGoldens.map((g) => g.groundTruth));
    const promptText = (candidatePrompt as Prompt).toText();
    for (const gt of evalGroundTruths) {
      expect(promptText).not.toContain(`Output: ${gt}`);
    }
  });

  it("emits a warning message on the demo_bootstrap phase event when the dataset is too small to hold out a demo pool", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const events: RunnerStatusEvent[] = [];
    const mipro = configure(
      new MIPROv2({ numTrials: 1, numInstructions: 1, demosPerCandidate: 1 }),
      scorer,
      fakeRewriter(),
    );
    mipro.statusCallback = (event) => events.push(event);

    await mipro.execute(basePrompt, oneGolden); // only 1 golden -> nothing to hold out

    expect(events).toContainEqual({
      type: "phase",
      algorithm: "MIPROv2",
      phase: "demo_bootstrap",
      message: expect.stringContaining("Not enough goldens"),
    });
  });

  it("does not emit a warning message when a demo/eval split was actually held out", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const events: RunnerStatusEvent[] = [];
    const mipro = configure(
      new MIPROv2({ numTrials: 1, numInstructions: 1, demosPerCandidate: 1 }),
      scorer,
      fakeRewriter(),
    );
    mipro.statusCallback = (event) => events.push(event);

    await mipro.execute(basePrompt, fiveGoldens);

    expect(events).toContainEqual({
      type: "phase",
      algorithm: "MIPROv2",
      phase: "demo_bootstrap",
    });
  });

  it("never splits (and never warns) when demosPerCandidate is 0 — there are no demos, so no leakage is possible", async () => {
    const scorer = fakeScorer({ "candidate-0": 0.5, "candidate-1": 0.4 });
    const events: RunnerStatusEvent[] = [];
    const mipro = configure(new MIPROv2({ numTrials: 1, numInstructions: 1 }), scorer, fakeRewriter());
    mipro.statusCallback = (event) => events.push(event);

    await mipro.execute(basePrompt, fiveGoldens);

    const calls = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0]![2]).toHaveLength(5);
    expect(calls[1]![2]).toHaveLength(5);
    expect(events).toContainEqual({
      type: "phase",
      algorithm: "MIPROv2",
      phase: "demo_bootstrap",
    });
  });
});

describe("MIPROv2 — defaults", () => {
  it("defaults to numInstructions=5, numTrials=10 (11 total evaluations)", async () => {
    const aggregates: Record<string, number> = { "candidate-0": 0.5 };
    for (let i = 1; i <= 10; i += 1) aggregates[`candidate-${i}`] = 0.5;
    const scorer = fakeScorer(aggregates);
    const rewriter = fakeRewriter(["a", "b", "c", "d", "e"]);
    const mipro = configure(new MIPROv2(), scorer, rewriter);

    await mipro.execute(basePrompt, oneGolden);

    expect(scorer.scorePrompt).toHaveBeenCalledTimes(11);
    expect(rewriter.propose).toHaveBeenCalledWith(5, expect.any(String), basePrompt);
  });
});
