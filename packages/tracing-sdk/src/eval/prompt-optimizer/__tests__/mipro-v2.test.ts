import { describe, expect, it, vi } from "vitest";
import { MIPROv2 } from "../algorithms/mipro-v2";
import { Prompt } from "../prompt";
import type { Scorer } from "../scorer";
import type { Rewriter } from "../rewriter";
import type {
  CandidateEvalScore,
  Golden,
  RunnerStatusEvent,
  ScorePromptResult,
} from "../types";

function fakeScorer(aggregateByText: (text: string) => number) {
  const scorePrompt = vi.fn(
    async (
      candidateId: string,
      prompt: Prompt,
      goldens: Golden[],
    ): Promise<ScorePromptResult> => {
      const aggregate = aggregateByText(prompt.toText());
      const scores = goldens.map<CandidateEvalScore>((golden, index) => ({
        goldenId: golden.id,
        goldenIndex: index,
        input: golden.input,
        expectedOutput: golden.groundTruth,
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
      return { candidateId, scores, aggregate };
    },
  );
  const generate = vi.fn(
    async (_prompt: Prompt, golden: Golden) => golden.groundTruth,
  );
  const allMetricsPassed = vi.fn(async () => true);
  return { scorePrompt, generate, allMetricsPassed } as unknown as Scorer;
}

function fakeRewriter(instructions: string[]) {
  return {
    propose: vi.fn(async () => instructions),
    rewrite: vi.fn(),
    rewriteFromDiagnosis: vi.fn(),
  } as unknown as Rewriter;
}

const goldens: Golden[] = [
  { id: "g0", input: "a", groundTruth: "A" },
  { id: "g1", input: "b", groundTruth: "B" },
  { id: "g2", input: "c", groundTruth: "C" },
];

describe("MIPROv2 (DeepEval-shaped search)", () => {
  it("emits proposal, bootstrap, and search phases", async () => {
    const scorer = fakeScorer(() => 0.5);
    const rewriter = fakeRewriter(["instr-A", "instr-B"]);
    const events: RunnerStatusEvent[] = [];
    const mipro = new MIPROv2({
      numCandidates: 3,
      numTrials: 2,
      minibatchSize: 2,
      minibatchFullEvalSteps: 1,
      numDemonstrationSets: 2,
      seed: 1,
    });
    mipro.scorer = scorer;
    mipro._rewriter = rewriter;
    mipro.statusCallback = (event) => events.push(event);

    await mipro.execute(new Prompt({ textTemplate: "base" }), goldens);

    const phases = events
      .filter((e) => e.type === "phase")
      .map((e) => (e.type === "phase" ? e.phase : ""));
    expect(phases).toEqual([
      "instruction_proposal",
      "demo_bootstrap",
      "search",
    ]);
    expect(events[0]).toMatchObject({ type: "start", algorithm: "MIPROv2" });
    expect(events.at(-1)?.type).toBe("done");
  });

  it("keeps a full-eval archive on paretoScores and can accept improvements", async () => {
    let call = 0;
    const scorePrompt = vi.fn(
      async (
        candidateId: string,
        prompt: Prompt,
        goldens: Golden[],
      ): Promise<ScorePromptResult> => {
        call += 1;
        // Baseline mediocre; every later full candidate wins.
        const aggregate = candidateId === "candidate-0" ? 0.4 : 0.95;
        const scores = goldens.map<CandidateEvalScore>((golden, index) => ({
          goldenId: golden.id,
          goldenIndex: index,
          input: golden.input,
          expectedOutput: golden.groundTruth,
          actualOutput: "out",
          scoresByMetric: { m: aggregate },
          aggregate,
          metrics: [
            { name: "m", category: "custom", score: aggregate, passed: true },
          ],
        }));
        return { candidateId, scores, aggregate };
      },
    );
    const scorer = {
      scorePrompt,
      generate: vi.fn(async (_p: Prompt, g: Golden) => g.groundTruth),
      allMetricsPassed: vi.fn(async () => true),
    } as unknown as Scorer;
    const rewriter = fakeRewriter(["instr-win"]);
    const mipro = new MIPROv2({
      numCandidates: 2,
      numTrials: 2,
      minibatchSize: 2,
      minibatchFullEvalSteps: 1,
      numDemonstrationSets: 1,
      maxBootstrappedDemos: 1,
      maxLabeledDemos: 1,
      seed: 2,
      epsilon: 1,
    });
    mipro.scorer = scorer;
    mipro._rewriter = rewriter;

    const { report } = await mipro.execute(
      new Prompt({ textTemplate: "base" }),
      goldens,
    );

    expect(Object.keys(report.paretoScores ?? {}).length).toBeGreaterThan(0);
    expect(report.acceptedIterations.length).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(1);
  });

  it("always includes the seed instruction in the search space via baseline scoring", async () => {
    const scorer = fakeScorer(() => 0.5);
    const rewriter = fakeRewriter(["other"]);
    const mipro = new MIPROv2({
      numCandidates: 2,
      numTrials: 1,
      minibatchFullEvalSteps: 1,
      seed: 3,
    });
    mipro.scorer = scorer;
    mipro._rewriter = rewriter;

    await mipro.execute(new Prompt({ textTemplate: "seed-prompt" }), goldens);

    expect(scorer.scorePrompt).toHaveBeenCalled();
    const firstCall = (scorer.scorePrompt as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(firstCall?.[0]).toBe("candidate-0");
    expect((firstCall?.[1] as Prompt).toText()).toBe("seed-prompt");
  });
});
