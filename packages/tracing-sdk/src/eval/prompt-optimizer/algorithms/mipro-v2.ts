import { randomUUID } from "node:crypto";
import { Prompt } from "../prompt";
import { Random } from "../random";
import { meanOfAll, sequenceSimilarity } from "../utils";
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
import { DemoBootstrapper, type DemoSet } from "./demo-bootstrapper";
import { InstructionProposer } from "./instruction-proposer";
import { sampleCategoricalTpe } from "./tpe";

export type MIPROv2SearchStrategy = "tpe" | "epsilon_greedy";

export type MIPROv2Config = {
  numCandidates?: number;
  numTrials?: number;
  minibatchSize?: number;
  minibatchFullEvalSteps?: number;
  maxBootstrappedDemos?: number;
  maxLabeledDemos?: number;
  numDemonstrationSets?: number;
  seed?: number;
  /**
   * Discrete search strategy over (instruction × demo).
   * Default `tpe` — categorical Tree-structured Parzen Estimator (no Optuna dep).
   * `epsilon_greedy` keeps the Phase-1 interim explorer.
   */
  searchStrategy?: MIPROv2SearchStrategy;
  /** Used when searchStrategy is epsilon_greedy. */
  epsilon?: number;
};

type TrialKey = string;

export class MIPROv2 implements AlgorithmRunner {
  readonly name = "MIPROv2";
  readonly random: Random;
  scorer!: Scorer;
  _rewriter!: Rewriter;
  statusCallback?: (event: RunnerStatusEvent) => void;

  private readonly config: Required<MIPROv2Config>;

  constructor(config: MIPROv2Config = {}) {
    this.config = {
      numCandidates: config.numCandidates ?? 10,
      numTrials: config.numTrials ?? 30,
      minibatchSize: config.minibatchSize ?? 25,
      minibatchFullEvalSteps: config.minibatchFullEvalSteps ?? 10,
      maxBootstrappedDemos: config.maxBootstrappedDemos ?? 4,
      maxLabeledDemos: config.maxLabeledDemos ?? 4,
      numDemonstrationSets: config.numDemonstrationSets ?? 5,
      seed: config.seed ?? 7,
      searchStrategy: config.searchStrategy ?? "tpe",
      epsilon: config.epsilon ?? 0.2,
    };
    this.random = new Random(this.config.seed);
  }

  async execute(
    prompt: Prompt,
    goldens: Golden[],
  ): Promise<AlgorithmExecuteResult> {
    if (!this.scorer) throw new Error("MIPROv2 requires a scorer.");
    if (!this._rewriter) throw new Error("MIPROv2 requires a rewriter.");
    if (goldens.length === 0) {
      throw new Error("MIPROv2 requires at least one golden.");
    }

    const optimizationId = randomUUID();
    this.emit({ type: "start", algorithm: this.name, optimizationId });

    const promptsJson: OptimizationReport["prompts"] = {
      "candidate-0": prompt.toJSON(),
    };
    const parents: Record<string, string | null> = { "candidate-0": null };
    const richScores: Record<string, CandidateEvalScore[]> = {};
    const paretoScores: Record<string, number[]> = {};
    const acceptedIterations: OptimizationReport["acceptedIterations"] = [];

    const baseline = await this.scorer.scorePrompt(
      "candidate-0",
      prompt,
      goldens,
    );
    richScores["candidate-0"] = baseline.scores;
    paretoScores["candidate-0"] = baseline.scores.map((row) => row.aggregate);
    this.emit({
      type: "score",
      candidateId: "candidate-0",
      aggregate: baseline.aggregate,
    });

    this.emit({
      type: "phase",
      algorithm: this.name,
      phase: "instruction_proposal",
    });
    const proposer = new InstructionProposer(this._rewriter);
    const instructions = await proposer.propose({
      prompt,
      goldens,
      count: this.config.numCandidates,
      random: this.random,
    });
    // Always keep seed instruction as index 0
    const instructionPool = [prompt.toText(), ...instructions].filter(
      (text, index, all) =>
        text.trim().length > 0 &&
        all.findIndex((other) => sequenceSimilarity(other, text) > 0.9) ===
          index,
    );

    this.emit({
      type: "phase",
      algorithm: this.name,
      phase: "demo_bootstrap",
    });
    const bootstrapper = new DemoBootstrapper(this.random);
    const demoSets = await bootstrapper.bootstrap({
      prompt,
      goldens,
      scorer: this.scorer,
      maxBootstrapped: this.config.maxBootstrappedDemos,
      maxLabeled: this.config.maxLabeledDemos,
      numSets: this.config.numDemonstrationSets,
    });

    this.emit({
      type: "phase",
      algorithm: this.name,
      phase: "search",
      message: `strategy=${this.config.searchStrategy}`,
    });

    const trialMeans = new Map<TrialKey, number[]>();
    let bestId = "candidate-0";
    let bestScore = baseline.aggregate;
    let bestPrompt = prompt;
    let candidateCounter = 0;

    for (let trial = 1; trial <= this.config.numTrials; trial += 1) {
      this.emit({
        type: "progress",
        algorithm: this.name,
        stepIndex: trial,
        totalSteps: this.config.numTrials,
        detail: `MIPROv2 trial ${trial}/${this.config.numTrials}`,
      });

      const instrIdx = this.pickIndex(instructionPool.length, trialMeans, "i");
      const demoIdx = this.pickIndex(demoSets.length, trialMeans, "d");
      const key: TrialKey = `${instrIdx}:${demoIdx}`;

      const candidatePrompt = renderPromptWithDemonstrations(
        instructionPool[instrIdx]!,
        demoSets[demoIdx]!,
        prompt,
      );
      candidateCounter += 1;
      const candidateId = `candidate-${candidateCounter}`;
      parents[candidateId] = bestId;
      promptsJson[candidateId] = candidatePrompt.toJSON();

      const minibatch = sampleWithoutReplacement(
        goldens,
        this.config.minibatchSize,
        this.random,
      );
      const mb = await this.scorer.scorePrompt(
        candidateId,
        candidatePrompt,
        minibatch,
      );
      const mbMeans = trialMeans.get(key) ?? [];
      mbMeans.push(mb.aggregate);
      trialMeans.set(key, mbMeans);

      const shouldFullEval =
        trial % this.config.minibatchFullEvalSteps === 0 ||
        trial === this.config.numTrials;

      if (shouldFullEval) {
        const full = await this.scorer.scorePrompt(
          candidateId,
          candidatePrompt,
          goldens,
        );
        richScores[candidateId] = full.scores;
        paretoScores[candidateId] = full.scores.map((row) => row.aggregate);
        const avg = full.aggregate;
        this.emit({ type: "score", candidateId, aggregate: avg });

        if (avg > bestScore + 1e-9) {
          acceptedIterations.push({
            iteration: trial,
            beforeId: bestId,
            afterId: candidateId,
            beforeScore: bestScore,
            afterScore: avg,
            delta: avg - bestScore,
          });
          this.emit({
            type: "accepted",
            beforeId: bestId,
            afterId: candidateId,
            delta: avg - bestScore,
          });
          bestId = candidateId;
          bestScore = avg;
          bestPrompt = candidatePrompt;
        } else {
          this.emit({
            type: "rejected",
            candidateId,
            bestId,
            delta: avg - bestScore,
          });
        }
      } else {
        richScores[candidateId] = mb.scores;
        this.emit({ type: "score", candidateId, aggregate: mb.aggregate });
      }
    }

    // Final pick = max mean over full-eval archive (paretoScores)
    let archiveBestId = bestId;
    let archiveBestScore = bestScore;
    for (const [id, vector] of Object.entries(paretoScores)) {
      const avg = meanOfAll(vector);
      if (avg > archiveBestScore + 1e-9) {
        archiveBestId = id;
        archiveBestScore = avg;
      }
    }
    if (archiveBestId !== bestId && promptsJson[archiveBestId]) {
      bestId = archiveBestId;
      bestScore = archiveBestScore;
      bestPrompt = Prompt.fromJSON(promptsJson[archiveBestId]!);
    }

    const report: OptimizationReport = {
      optimizationId,
      algorithm: this.name,
      bestId,
      acceptedIterations,
      parents,
      scores: richScores,
      paretoScores,
      prompts: promptsJson,
    };

    this.emit({ type: "done", bestId, bestScore });
    return { bestPrompt, report };
  }

  /**
   * Discrete categorical pick for instruction or demo index.
   * Default TPE; epsilon-greedy remains available for ablations.
   */
  private pickIndex(
    n: number,
    trialMeans: Map<TrialKey, number[]>,
    kind: "i" | "d",
  ): number {
    if (n <= 1) return 0;

    const observations = [];
    for (const [key, values] of trialMeans) {
      const [iPart, dPart] = key.split(":");
      const part = kind === "i" ? iPart : dPart;
      const index = Number(part);
      if (!Number.isFinite(index)) continue;
      observations.push({ index, score: meanOfAll(values) });
    }

    if (this.config.searchStrategy === "tpe") {
      return sampleCategoricalTpe({
        n,
        observations,
        random: this.random,
      });
    }

    if (this.random.next() < this.config.epsilon) {
      return this.random.int(n);
    }

    const averages = Array.from({ length: n }, (_, index) => {
      const samples = observations
        .filter((row) => row.index === index)
        .map((row) => row.score);
      return samples.length === 0 ? 0 : meanOfAll(samples);
    });
    let best = 0;
    for (let i = 1; i < averages.length; i += 1) {
      if (averages[i]! > averages[best]!) best = i;
    }
    if (observations.length === 0) return this.random.int(n);
    return best;
  }

  private emit(event: RunnerStatusEvent): void {
    this.statusCallback?.(event);
  }
}

function renderPromptWithDemonstrations(
  instruction: string,
  demoSet: DemoSet,
  base: Prompt,
): Prompt {
  const demos = demoSet.demos
    .map((demo) => `Input: ${demo.input}\nOutput: ${demo.output}`)
    .join("\n\n");
  const text = [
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
    "Template variables from the original prompt must be preserved if present:",
    base.toText().includes("{{") ? base.toText() : "",
  ]
    .filter(Boolean)
    .join("\n");

  if (base.messagesTemplate) {
    return new Prompt({
      messagesTemplate: [
        { role: "system", content: text },
        ...base.messagesTemplate.filter((message) => message.role !== "system"),
      ],
    });
  }
  return new Prompt({ textTemplate: text });
}

function sampleWithoutReplacement(
  goldens: Golden[],
  size: number,
  random: Random,
): Golden[] {
  if (goldens.length <= size) return [...goldens];
  return random.shuffle(goldens).slice(0, size);
}
