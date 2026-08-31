import type { Random } from "../random";

export type CategoricalObservation = {
  index: number;
  score: number;
};

/**
 * Lightweight categorical TPE (Optuna-style) without an Optuna dependency.
 * Splits observations into good/bad by gamma-quantile, then samples from
 * l(x)/g(x) with Laplace-smoothed categorical densities.
 */
export function sampleCategoricalTpe(params: {
  n: number;
  observations: CategoricalObservation[];
  random: Random;
  /** Fraction of top scores treated as "good". Default 0.25. */
  gamma?: number;
  /** Explore uniformly until this many observations exist. Default 2. */
  minObservations?: number;
}): number {
  const n = Math.max(1, params.n);
  if (n === 1) return 0;

  const minObservations = params.minObservations ?? 2;
  if (params.observations.length < minObservations) {
    return params.random.int(n);
  }

  const gamma = Math.min(0.5, Math.max(0.05, params.gamma ?? 0.25));
  const sorted = [...params.observations].sort((a, b) => b.score - a.score);
  const goodCount = Math.max(1, Math.floor(sorted.length * gamma));
  const good = sorted.slice(0, goodCount);
  const bad = sorted.slice(goodCount);
  const badSet =
    bad.length > 0 ? bad : sorted.slice(Math.floor(sorted.length / 2));

  const goodCounts = countIndexes(good, n);
  const badCounts = countIndexes(badSet, n);
  const goodTotal = good.length + n; // Laplace
  const badTotal = badSet.length + n;

  const weights = Array.from({ length: n }, (_, index) => {
    const l = (goodCounts[index]! + 1) / goodTotal;
    const g = (badCounts[index]! + 1) / badTotal;
    return l / g;
  });

  const sum = weights.reduce((acc, value) => acc + value, 0);
  let ticket = params.random.next() * sum;
  for (let index = 0; index < n; index += 1) {
    ticket -= weights[index]!;
    if (ticket <= 0) return index;
  }
  return n - 1;
}

function countIndexes(
  observations: CategoricalObservation[],
  n: number,
): number[] {
  const counts = Array.from({ length: n }, () => 0);
  for (const observation of observations) {
    if (observation.index >= 0 && observation.index < n) {
      counts[observation.index]! += 1;
    }
  }
  return counts;
}
