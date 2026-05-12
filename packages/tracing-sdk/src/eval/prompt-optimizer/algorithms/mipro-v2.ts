import { Prompt } from "../prompt";
import { Random } from "../random";
import type {
  AlgorithmExecuteResult,
  AlgorithmRunner,
  CandidateEvalScore,
  Golden,
  OptimizationReport,
  RunnerStatusEvent,
} from "../types";
import type { Scorer } from "../scorer";
import type { Rewriter } from "../rewriter";
import { DemoBootstrapper } from "./demo-bootstrapper";
import { InstructionProposer } from "./instruction-proposer";

export type MIPROv2Config = {
  numInstructions?: number;
  numTrials?: number;
  demosPerCandidate?: number;
  seed?: number;
};

type Candidate = {
  id: string;
  prompt: Prompt;
  aggregate: number;
  scores: CandidateEvalScore[];
};

export class MIPROv2 implements AlgorithmRunner {
  readonly name = "MIPROv2";
  readonly random: Random;
  scorer!: Scorer;
  _rewriter!: Rewriter;
  statusCallback?: (event: RunnerStatusEvent) => void;

  private readonly config: Required<MIPROv2Config>;

  constructor(config: MIPROv2Config = {}) {
    this.config = {
      numInstructions: config.numInstructions ?? 5,
      numTrials: config.numTrials ?? 10,
      demosPerCandidate: config.demosPerCandidate ?? 0,
      seed: config.seed ?? 7,
    };
    this.random = new Random(this.config.seed);
  }

  async execute(prompt: Prompt, goldens: Golden[]): Promise<AlgorithmExecuteResult> {
    const optimizationId = makeId("opt");
    const report = createReport(optimizationId, this.name, prompt);
    this.emit({ type: "start", algorithm: this.name, optimizationId });

    const baseline = await this.evaluate("candidate-0", prompt, goldens, report);
    let best = baseline;

    this.emit({
      type: "phase",
      algorithm: this.name,
      phase: "instruction_proposal",
    });
    const proposer = new InstructionProposer(this._rewriter);
    const instructions = await proposer.propose({
      prompt,
      goldens,
      count: this.config.numInstructions,
    });

    this.emit({
      type: "phase",
      algorithm: this.name,
      phase: "demo_bootstrap",
    });
    const bootstrapper = new DemoBootstrapper(this.random);

    this.emit({ type: "phase", algorithm: this.name, phase: "search" });
    for (let trial = 1; trial <= this.config.numTrials; trial += 1) {
      const candidateId = `candidate-${trial}`;
      const instruction = this.random.pick(instructions);
      const demos = bootstrapper.build(goldens, this.config.demosPerCandidate);
      const candidatePrompt = buildPrompt(prompt, instruction, demos);

      report.parents[candidateId] = "candidate-0";
      report.prompts[candidateId] = candidatePrompt.toJSON();

      const candidate = await this.evaluate(
        candidateId,
        candidatePrompt,
        goldens,
        report,
      );
      const delta = candidate.aggregate - best.aggregate;
      if (delta > 0.0001) {
        report.acceptedIterations.push({
          iteration: trial,
          beforeId: best.id,
          afterId: candidate.id,
          beforeScore: best.aggregate,
          afterScore: candidate.aggregate,
          delta,
        });
        this.emit({
          type: "accepted",
          beforeId: best.id,
          afterId: candidate.id,
          delta,
        });
        best = candidate;
      } else if (Math.abs(delta) <= 0.0001) {
        this.emit({ type: "tie", candidateId, score: candidate.aggregate });
      }
    }

    report.bestId = best.id;
    this.emit({ type: "done", bestId: best.id, bestScore: best.aggregate });
    return { bestPrompt: best.prompt, report };
  }

  private async evaluate(
    candidateId: string,
    prompt: Prompt,
    goldens: Golden[],
    report: OptimizationReport,
  ): Promise<Candidate> {
    try {
      const result = await this.scorer.scorePrompt(candidateId, prompt, goldens);
      report.scores[candidateId] = result.scores;
      report.prompts[candidateId] = prompt.toJSON();
      this.emit({
        type: "score",
        candidateId,
        aggregate: result.aggregate,
      });
      return {
        id: candidateId,
        prompt,
        aggregate: result.aggregate,
        scores: result.scores,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.emit({ type: "error", candidateId, message });
      throw error;
    }
  }

  private emit(event: RunnerStatusEvent): void {
    this.statusCallback?.(event);
  }
}

function buildPrompt(base: Prompt, instruction: string, demos: string): Prompt {
  return base.cloneWithText(
    [
      instruction.trim(),
      demos
        ? [
            "",
            "Examples:",
            demos,
            "",
            "Now solve the next input using the same output format.",
          ].join("\n")
        : "",
      "",
      "Base prompt:",
      base.toText(),
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

function createReport(
  optimizationId: string,
  algorithm: string,
  prompt: Prompt,
): OptimizationReport {
  return {
    optimizationId,
    algorithm,
    bestId: "candidate-0",
    acceptedIterations: [],
    parents: { "candidate-0": null },
    scores: {},
    prompts: { "candidate-0": prompt.toJSON() },
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}
