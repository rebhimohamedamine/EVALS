import type {
  PromptConfigurationId,
  ScoreTable,
  ScoreVector,
} from "./prompt-configuration";
import type { Random } from "./random";

/** DeepEval policies._is_dominated default for frontier sampling. */
export const PARETO_FRONTIER_MIN_DELTA = 0.01;
/** DeepEval GEPA_MIN_DELTA for GEPA acceptance / archive prune. */
export const GEPA_MIN_DELTA = 0;

/**
 * True if `candidate` is dominated by `other`:
 * other ≥ candidate on all dims AND other > candidate + minDelta on ≥1 dim.
 */
export function isDominated(
  candidate: ScoreVector,
  other: ScoreVector,
  minDelta = PARETO_FRONTIER_MIN_DELTA,
): boolean {
  if (candidate.length !== other.length) {
    throw new Error(
      `[policies] score vector length mismatch: ${candidate.length} vs ${other.length}`,
    );
  }
  const otherGeEverywhere = candidate.every(
    (score, index) => other[index]! + 1e-9 >= score,
  );
  const otherGtSomewhere = candidate.some(
    (score, index) => other[index]! > score + minDelta,
  );
  return otherGeEverywhere && otherGtSomewhere;
}

export function paretoFrontier(
  ids: readonly PromptConfigurationId[],
  scoreTable: ScoreTable,
  minDelta = PARETO_FRONTIER_MIN_DELTA,
): PromptConfigurationId[] {
  let frontier: PromptConfigurationId[] = [];
  for (const id of ids) {
    const candidate = scoreTable[id];
    if (!candidate) continue;
    if (
      frontier.some((frontierId) =>
        isDominated(candidate, scoreTable[frontierId]!, minDelta),
      )
    ) {
      continue;
    }
    frontier = frontier.filter(
      (frontierId) =>
        !isDominated(scoreTable[frontierId]!, candidate, minDelta),
    );
    frontier.push(id);
  }
  return frontier;
}

export function frequencyWeights(
  scoreTable: ScoreTable,
): Record<PromptConfigurationId, number> {
  const ids = Object.keys(scoreTable);
  if (ids.length === 0) return {};

  const example = scoreTable[ids[0]!]!;
  const numInstances = example.length;
  const perInstanceFrontiers: PromptConfigurationId[][] = [];

  for (let i = 0; i < numInstances; i += 1) {
    let best = -Infinity;
    for (const id of ids) {
      best = Math.max(best, scoreTable[id]![i]!);
    }
    const winners = ids.filter((id) => scoreTable[id]![i] === best);
    const oneDimTable: ScoreTable = Object.fromEntries(
      winners.map((id) => [id, [scoreTable[id]![i]!]]),
    );
    perInstanceFrontiers.push(paretoFrontier(winners, oneDimTable));
  }

  const candidateUnion = [
    ...new Set(perInstanceFrontiers.flatMap((frontier) => frontier)),
  ].sort();
  const globalFrontier = paretoFrontier(candidateUnion, scoreTable);

  const frequency: Record<PromptConfigurationId, number> = Object.fromEntries(
    globalFrontier.map((id) => [id, 0]),
  );
  for (const winners of perInstanceFrontiers) {
    for (const id of winners) {
      if (id in frequency) frequency[id] = (frequency[id] ?? 0) + 1;
    }
  }
  return frequency;
}

export function sampleByFrequency(
  frequency: Record<PromptConfigurationId, number>,
  random: Random,
): PromptConfigurationId {
  const items = Object.entries(frequency);
  if (items.length === 0) {
    throw new Error("[policies] No prompt configurations to sample.");
  }
  const totalWeight = items.reduce((sum, [, weight]) => sum + weight, 0);
  if (totalWeight === 0) {
    return random.pick(items.map(([id]) => id));
  }
  let r = random.next() * totalWeight;
  for (const [id, weight] of items) {
    r -= weight;
    if (r <= 0) return id;
  }
  return items[items.length - 1]![0];
}

export function selectPromptConfigurationPareto(
  scoreTable: ScoreTable,
  random: Random,
): PromptConfigurationId {
  return sampleByFrequency(frequencyWeights(scoreTable), random);
}

export type TieBreaker = "prefer_root" | "prefer_child" | "random";

export function pickBestWithTies(params: {
  totals: Record<PromptConfigurationId, number>;
  parentsById: Record<PromptConfigurationId, PromptConfigurationId | null>;
  random: Random;
  tieTolerance?: number;
  policy?: TieBreaker;
}): {
  chosenId: PromptConfigurationId;
  tiedIds: PromptConfigurationId[];
  maxScore: number;
} {
  const {
    totals,
    parentsById,
    random,
    tieTolerance = 1e-9,
    policy = "prefer_root",
  } = params;
  const ids = Object.keys(totals);
  if (ids.length === 0) {
    throw new Error(
      "[policies] No candidate prompt configuration to choose from.",
    );
  }

  const maxScore = Math.max(...Object.values(totals));
  const tied = ids.filter(
    (id) => Math.abs(totals[id]! - maxScore) <= tieTolerance,
  );
  if (tied.length === 1) {
    return { chosenId: tied[0]!, tiedIds: tied, maxScore };
  }

  if (policy === "prefer_child") {
    const childIds = tied.filter((id) => parentsById[id] != null);
    if (childIds.length > 0) {
      for (let i = ids.length - 1; i >= 0; i -= 1) {
        const id = ids[i]!;
        if (childIds.includes(id)) {
          return { chosenId: id, tiedIds: tied, maxScore };
        }
      }
    }
  }

  if (policy === "random") {
    return { chosenId: random.pick(tied), tiedIds: tied, maxScore };
  }

  const rootIds = tied.filter((id) => parentsById[id] == null);
  return {
    chosenId: rootIds[0] ?? tied[0]!,
    tiedIds: tied,
    maxScore,
  };
}
