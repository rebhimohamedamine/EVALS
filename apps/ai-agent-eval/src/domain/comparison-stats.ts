// Pure, dependency-free statistics for A/B version comparison.
// Everything here is deterministic (seeded bootstrap) so it is testable and
// reproducible across queue-run and inline-run entrypoints.

export type PairStatus = "paired" | "missing_a" | "missing_b";

export type PairedScoreDiff = {
  exampleId: string;
  scoreA: number | null;
  scoreB: number | null;
  delta: number | null;
  pairStatus: PairStatus;
};

export type ConfidenceInterval = {
  mean: number;
  lo: number;
  hi: number;
  samples: number;
  alpha: number;
};

export type PairedComparisonStats = {
  nPaired: number;
  nMissingA: number;
  nMissingB: number;
  meanDelta: number | null;
  meanA: number | null;
  meanB: number | null;
  winRate: number | null;
  lossRate: number | null;
  tieRate: number | null;
  bootstrapCI: ConfidenceInterval | null;
  // Regression is "real" only when the bootstrap CI for the paired delta lies
  // entirely on one side of zero — i.e. not just "avg went down".
  significant: boolean;
  direction: "improved" | "regressed" | "inconclusive";
};

export type BootstrapOptions = {
  samples?: number;
  alpha?: number;
  seed?: number;
};

const DEFAULT_SAMPLES = 2000;
const DEFAULT_ALPHA = 0.05;
const TIE_EPSILON = 1e-9;

export function mean(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function stdDev(values: ReadonlyArray<number>): number | null {
  if (values.length < 2) return null;
  const m = mean(values)!;
  const variance =
    values.reduce((sum, value) => sum + (value - m) ** 2, 0) /
    (values.length - 1);
  return Math.sqrt(variance);
}

// Deterministic PRNG (mulberry32) so bootstrap CIs are reproducible.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted: ReadonlyArray<number>, q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sorted[lower]!;
  const weight = pos - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
}

// Percentile bootstrap of the sample mean. Returns null for empty input.
export function bootstrapMeanCI(
  values: ReadonlyArray<number>,
  options: BootstrapOptions = {},
): ConfidenceInterval | null {
  if (values.length === 0) return null;
  const samples = Math.max(1, options.samples ?? DEFAULT_SAMPLES);
  const alpha = options.alpha ?? DEFAULT_ALPHA;
  const observedMean = mean(values)!;

  if (values.length === 1) {
    return {
      mean: observedMean,
      lo: observedMean,
      hi: observedMean,
      samples,
      alpha,
    };
  }

  const rand = mulberry32(options.seed ?? 1);
  const means = new Array<number>(samples);
  for (let i = 0; i < samples; i += 1) {
    let sum = 0;
    for (let j = 0; j < values.length; j += 1) {
      sum += values[Math.floor(rand() * values.length)]!;
    }
    means[i] = sum / values.length;
  }
  means.sort((a, b) => a - b);

  return {
    mean: observedMean,
    lo: percentile(means, alpha / 2),
    hi: percentile(means, 1 - alpha / 2),
    samples,
    alpha,
  };
}

// Union join keyed by exampleId — never zero-fills a missing side.
export function buildPairedScoreDiffs(
  scoresA: ReadonlyMap<string, number>,
  scoresB: ReadonlyMap<string, number>,
): PairedScoreDiff[] {
  const ids = new Set<string>([...scoresA.keys(), ...scoresB.keys()]);
  const diffs: PairedScoreDiff[] = [];
  for (const exampleId of ids) {
    const hasA = scoresA.has(exampleId);
    const hasB = scoresB.has(exampleId);
    const scoreA = hasA ? scoresA.get(exampleId)! : null;
    const scoreB = hasB ? scoresB.get(exampleId)! : null;
    const pairStatus: PairStatus = hasA && hasB
      ? "paired"
      : hasA
        ? "missing_b"
        : "missing_a";
    diffs.push({
      exampleId,
      scoreA,
      scoreB,
      delta: hasA && hasB ? scoreB! - scoreA! : null,
      pairStatus,
    });
  }
  return diffs;
}

// Paired-only statistics: mean delta, win/loss/tie rates and a bootstrap CI on
// the per-case delta. Missing cases are counted, never imputed as zero.
export function pairedComparisonStats(
  diffs: ReadonlyArray<PairedScoreDiff>,
  options: BootstrapOptions = {},
): PairedComparisonStats {
  const paired = diffs.filter(
    (diff): diff is PairedScoreDiff & { scoreA: number; scoreB: number; delta: number } =>
      diff.pairStatus === "paired",
  );
  const nMissingA = diffs.filter((diff) => diff.pairStatus === "missing_a").length;
  const nMissingB = diffs.filter((diff) => diff.pairStatus === "missing_b").length;

  if (paired.length === 0) {
    return {
      nPaired: 0,
      nMissingA,
      nMissingB,
      meanDelta: null,
      meanA: null,
      meanB: null,
      winRate: null,
      lossRate: null,
      tieRate: null,
      bootstrapCI: null,
      significant: false,
      direction: "inconclusive",
    };
  }

  const deltas = paired.map((diff) => diff.delta);
  const wins = paired.filter((diff) => diff.delta > TIE_EPSILON).length;
  const losses = paired.filter((diff) => diff.delta < -TIE_EPSILON).length;
  const ties = paired.length - wins - losses;
  const bootstrapCI = bootstrapMeanCI(deltas, options);

  const significant =
    bootstrapCI !== null && (bootstrapCI.lo > 0 || bootstrapCI.hi < 0);
  const meanDelta = mean(deltas)!;
  const direction = !significant
    ? "inconclusive"
    : meanDelta > 0
      ? "improved"
      : "regressed";

  return {
    nPaired: paired.length,
    nMissingA,
    nMissingB,
    meanDelta,
    meanA: mean(paired.map((diff) => diff.scoreA)),
    meanB: mean(paired.map((diff) => diff.scoreB)),
    winRate: wins / paired.length,
    lossRate: losses / paired.length,
    tieRate: ties / paired.length,
    bootstrapCI,
    significant,
    direction,
  };
}
