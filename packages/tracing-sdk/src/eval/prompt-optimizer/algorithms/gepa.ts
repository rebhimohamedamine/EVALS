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

export type GEPAConfig = {
  iterations?: number;
  poolSize?: number;
  seed?: number;
  improvementThreshold?: number;
};

export type PoolItem = {
  id: string;
  prompt: Prompt;
  aggregate: number;
  scores: CandidateEvalScore[];
};

export class GEPA implements AlgorithmRunner {
  readonly name = "GEPA";
  readonly random: Random;
  scorer!: Scorer;
  _rewriter!: Rewriter;
  statusCallback?: (event: RunnerStatusEvent) => void;

  private readonly config: Required<GEPAConfig>;

  constructor(config: GEPAConfig = {}) {
    this.config = {
      iterations: config.iterations ?? 8,
      poolSize: config.poolSize ?? 3,
      seed: config.seed ?? 1,
      improvementThreshold: config.improvementThreshold ?? 0.0001,
    };
    this.random = new Random(this.config.seed);
  }

  async execute(prompt: Prompt, goldens: Golden[]): Promise<AlgorithmExecuteResult> {
    const optimizationId = makeId("opt");
    const report = createReport(optimizationId, this.name, prompt);
    this.emit({ type: "start", algorithm: this.name, optimizationId });

    const initial = await this.evaluate("candidate-0", prompt, goldens, report);
    let pool: PoolItem[] = [initial];
    let best = initial;

    for (let iteration = 1; iteration <= this.config.iterations; iteration += 1) {
      const parent = this.random.pick(pool);
      const candidateId = `candidate-${iteration}`;
      const candidatePrompt = await this._rewriter.rewrite(
        parent.prompt,
        `Mutate candidate ${parent.id}. Focus on examples where score is weakest and keep the output format strict.`,
      );

      report.parents[candidateId] = parent.id;
      report.prompts[candidateId] = candidatePrompt.toJSON();

      const candidate = await this.evaluate(
        candidateId,
        candidatePrompt,
        goldens,
        report,
      );

      const delta = candidate.aggregate - best.aggregate;
      if (delta > this.config.improvementThreshold) {
        report.acceptedIterations.push({
          iteration,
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
      } else if (Math.abs(delta) <= this.config.improvementThreshold) {
        this.emit({ type: "tie", candidateId, score: candidate.aggregate });
      } else {
        this.emit({ type: "rejected", candidateId, bestId: best.id, delta });
      }

      pool = keepParetoLikeTopK([...pool, candidate], this.config.poolSize);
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
  ): Promise<PoolItem> {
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

/**
 * Keeps the genuine Pareto frontier (candidates not dominated on every golden
 * by any single other candidate) so a per-golden specialist with a mediocre
 * average can still survive as a future mutation parent. Falls back to
 * aggregate ranking to fill remaining slots, or to cut the frontier down,
 * so the pool never exceeds `topK`.
 */
export function keepParetoLikeTopK(items: PoolItem[], topK: number): PoolItem[] {
  const cap = Math.max(1, topK);
  const byAggregateDesc = (a: PoolItem, b: PoolItem) => b.aggregate - a.aggregate;
  const frontier = paretoFrontier(items);

  if (frontier.length > cap) {
    return [...frontier].sort(byAggregateDesc).slice(0, cap);
  }

  const frontierIds = new Set(frontier.map((item) => item.id));
  const rest = items.filter((item) => !frontierIds.has(item.id)).sort(byAggregateDesc);
  return [...frontier, ...rest].slice(0, cap).sort(byAggregateDesc);
}

/** Candidates with no other candidate dominating them across every golden index. */
function paretoFrontier(items: PoolItem[]): PoolItem[] {
  return items.filter((item) => !items.some((other) => dominates(other, item)));
}

/** True when `a` scores at least as well as `b` on every golden and strictly better on at least one. */
function dominates(a: PoolItem, b: PoolItem): boolean {
  if (a === b) return false;
  let strictlyBetterSomewhere = false;

  for (let index = 0; index < b.scores.length; index += 1) {
    const aScore = a.scores[index]?.aggregate ?? Number.NEGATIVE_INFINITY;
    const bScore = b.scores[index]?.aggregate ?? Number.NEGATIVE_INFINITY;
    if (aScore < bScore) return false;
    if (aScore > bScore) strictlyBetterSomewhere = true;
  }

  return strictlyBetterSomewhere;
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
