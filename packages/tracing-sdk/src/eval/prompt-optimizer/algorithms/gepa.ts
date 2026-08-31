import { randomUUID } from "node:crypto";
import { Prompt } from "../prompt";
import { Random } from "../random";
import {
  createPromptConfiguration,
  DEFAULT_MODULE_ID,
  type PromptConfiguration,
  type PromptConfigurationId,
  type ScoreTable,
} from "../prompt-configuration";
import {
  GEPA_MIN_DELTA,
  isDominated,
  pickBestWithTies,
  selectPromptConfigurationPareto,
  type TieBreaker,
} from "../policies";
import {
  drawMinibatch,
  meanOfAll,
  promptsEquivalent,
  splitGoldens,
} from "../utils";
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

export type GEPAConfig = {
  iterations?: number;
  paretoSize?: number;
  minibatchSize?: number;
  patience?: number;
  seed?: number;
  tieBreaker?: TieBreaker;
};

const GEPA_TIE_TOLERANCE = 1e-9;

export class GEPA implements AlgorithmRunner {
  readonly name = "GEPA";
  readonly random: Random;
  scorer!: Scorer;
  _rewriter!: Rewriter;
  statusCallback?: (event: RunnerStatusEvent) => void;

  private readonly config: Required<Omit<GEPAConfig, "seed" | "tieBreaker">> & {
    seed: number;
    tieBreaker: TieBreaker;
  };

  constructor(config: GEPAConfig = {}) {
    this.config = {
      iterations: config.iterations ?? 5,
      paretoSize: config.paretoSize ?? 3,
      minibatchSize: config.minibatchSize ?? 8,
      patience: config.patience ?? 3,
      seed: config.seed ?? 1,
      tieBreaker: config.tieBreaker ?? "prefer_child",
    };
    if (this.config.iterations < 1) throw new Error("iterations must be >= 1");
    if (this.config.minibatchSize < 1)
      throw new Error("minibatchSize must be >= 1");
    if (this.config.paretoSize < 1) throw new Error("paretoSize must be >= 1");
    this.random = new Random(this.config.seed);
  }

  async execute(
    prompt: Prompt,
    goldens: Golden[],
  ): Promise<AlgorithmExecuteResult> {
    if (goldens.length < 2) {
      throw new Error(
        `GEPA requires at least 2 goldens, received ${goldens.length}.`,
      );
    }
    if (!this.scorer) throw new Error("GEPA requires a scorer.");
    if (!this._rewriter) throw new Error("GEPA requires a rewriter.");

    const optimizationId = randomUUID();
    this.emit({ type: "start", algorithm: this.name, optimizationId });

    const { dFeedback, dPareto } = splitGoldens(
      goldens,
      this.config.paretoSize,
      this.random,
    );

    const root = createPromptConfiguration({
      prompts: { [DEFAULT_MODULE_ID]: prompt },
      id: "candidate-0",
    });

    const configs = new Map<PromptConfigurationId, PromptConfiguration>([
      [root.id, root],
    ]);
    const parentsById: Record<
      PromptConfigurationId,
      PromptConfigurationId | null
    > = {
      [root.id]: null,
    };
    const paretoScoreTable: ScoreTable = {};
    const richScores: Record<string, CandidateEvalScore[]> = {};
    const promptsJson: OptimizationReport["prompts"] = {
      [root.id]: prompt.toJSON(),
    };
    const acceptedIterations: OptimizationReport["acceptedIterations"] = [];

    const rootPareto = await this.scoreAndStore(
      root,
      dPareto,
      paretoScoreTable,
      richScores,
    );
    this.emit({
      type: "score",
      candidateId: root.id,
      aggregate: meanOfAll(rootPareto),
    });

    let consecutiveRejections = 0;
    let candidateCounter = 0;

    for (
      let iteration = 1;
      iteration <= this.config.iterations;
      iteration += 1
    ) {
      this.emit({
        type: "progress",
        algorithm: this.name,
        stepIndex: iteration,
        totalSteps: this.config.iterations,
        detail: `GEPA iteration ${iteration}/${this.config.iterations}`,
      });

      if (dFeedback.length === 0) break;

      const parentId = selectPromptConfigurationPareto(
        paretoScoreTable,
        this.random,
      );
      const parent = configs.get(parentId)!;
      const minibatch = drawMinibatch(
        dFeedback,
        this.config.minibatchSize,
        this.random,
      );

      const diagnosis = await this.scorer.getMinibatchFeedback(
        parent,
        DEFAULT_MODULE_ID,
        minibatch,
      );
      const parentMb = await this.scorer.scoreMinibatch(parent, minibatch);

      const childPrompt = await this._rewriter.rewriteFromDiagnosis(
        parent.prompts[DEFAULT_MODULE_ID]!,
        diagnosis,
      );
      if (promptsEquivalent(parent.prompts[DEFAULT_MODULE_ID]!, childPrompt)) {
        this.emit({
          type: "skipped",
          candidateId: parent.id,
          reason: "Child prompt unchanged after rewrite",
        });
        continue;
      }

      candidateCounter += 1;
      const childId = `candidate-${candidateCounter}`;
      const child = createPromptConfiguration({
        id: childId,
        parent: parent.id,
        prompts: { ...parent.prompts, [DEFAULT_MODULE_ID]: childPrompt },
      });
      promptsJson[childId] = childPrompt.toJSON();
      parentsById[childId] = parent.id;

      const childMb = await this.scorer.scoreMinibatch(child, minibatch);
      if (childMb <= parentMb) {
        this.emit({
          type: "skipped",
          candidateId: childId,
          reason: "Minibatch score did not improve",
        });
        continue;
      }

      const childPareto = await this.scoreAndStore(
        child,
        dPareto,
        paretoScoreTable,
        richScores,
        /* dry */ true,
      );
      const parentPareto = paretoScoreTable[parent.id]!;
      const accepted = this.shouldAcceptChild(
        childPareto,
        parentPareto,
        paretoScoreTable,
      );

      if (!accepted) {
        consecutiveRejections += 1;
        this.emit({
          type: "rejected",
          candidateId: childId,
          bestId: parent.id,
          delta: meanOfAll(childPareto) - meanOfAll(parentPareto),
        });
        if (consecutiveRejections >= this.config.patience) {
          this.emit({
            type: "phase",
            algorithm: this.name,
            phase: "early_stop",
            message: `patience=${this.config.patience}`,
          });
          break;
        }
        continue;
      }

      consecutiveRejections = 0;
      configs.set(childId, child);
      paretoScoreTable[childId] = childPareto;
      // prune dominated archive members
      for (const [configId, scores] of Object.entries(paretoScoreTable)) {
        if (configId === childId) continue;
        if (isDominated(scores, childPareto, GEPA_MIN_DELTA)) {
          delete paretoScoreTable[configId];
        }
      }

      const before = meanOfAll(parentPareto);
      const after = meanOfAll(childPareto);
      acceptedIterations.push({
        iteration,
        beforeId: parent.id,
        afterId: childId,
        beforeScore: before,
        afterScore: after,
        delta: after - before,
      });
      this.emit({
        type: "score",
        candidateId: childId,
        aggregate: after,
      });
      this.emit({
        type: "accepted",
        beforeId: parent.id,
        afterId: childId,
        delta: after - before,
      });
    }

    if (Object.keys(paretoScoreTable).length === 0) {
      throw new Error("GEPA finished without Pareto scores.");
    }

    const totals = Object.fromEntries(
      Object.entries(paretoScoreTable).map(([id, vector]) => [
        id,
        meanOfAll(vector),
      ]),
    );
    const { chosenId, tiedIds, maxScore } = pickBestWithTies({
      totals,
      parentsById,
      random: this.random,
      tieTolerance: GEPA_TIE_TOLERANCE,
      policy: this.config.tieBreaker,
    });
    if (tiedIds.length > 1) {
      this.emit({
        type: "tie",
        candidateId: chosenId,
        score: maxScore,
        detail: `tie among ${tiedIds.length} configs; policy=${this.config.tieBreaker}`,
      });
    }

    const bestConfig = configs.get(chosenId) ?? root;
    // Ensure rich scores exist for archive members scored only as vectors
    for (const [id, vector] of Object.entries(paretoScoreTable)) {
      if (!richScores[id]) {
        richScores[id] = vector.map((aggregate, index) => ({
          goldenId: dPareto[index]?.id ?? `pareto-${index}`,
          goldenIndex: index,
          input: dPareto[index]?.input ?? "",
          expectedOutput: dPareto[index]?.groundTruth,
          actualOutput: "",
          scoresByMetric: { aggregate },
          aggregate,
          metrics: [],
        }));
      }
    }

    const report: OptimizationReport = {
      optimizationId,
      algorithm: this.name,
      bestId: chosenId,
      acceptedIterations,
      parents: parentsById,
      scores: richScores,
      paretoScores: { ...paretoScoreTable },
      prompts: promptsJson,
    };

    this.emit({ type: "done", bestId: chosenId, bestScore: maxScore });
    return {
      bestPrompt: bestConfig.prompts[DEFAULT_MODULE_ID]!,
      report,
    };
  }

  private shouldAcceptChild(
    childScores: number[],
    parentScores: number[],
    archive: ScoreTable,
  ): boolean {
    if (isDominated(childScores, parentScores, GEPA_MIN_DELTA)) return false;
    for (const existing of Object.values(archive)) {
      if (isDominated(childScores, existing, GEPA_MIN_DELTA)) return false;
    }
    return true;
  }

  private async scoreAndStore(
    configuration: PromptConfiguration,
    dPareto: Golden[],
    paretoScoreTable: ScoreTable,
    richScores: Record<string, CandidateEvalScore[]>,
    dry = false,
  ): Promise<number[]> {
    const prompt = configuration.prompts[DEFAULT_MODULE_ID]!;
    const scored = await this.scorer.scorePrompt(
      configuration.id,
      prompt,
      dPareto,
    );
    richScores[configuration.id] = scored.scores;
    if (!dry) {
      paretoScoreTable[configuration.id] = scored.scores.map(
        (row) => row.aggregate,
      );
    }
    return scored.scores.map((row) => row.aggregate);
  }

  private emit(event: RunnerStatusEvent): void {
    this.statusCallback?.(event);
  }
}
