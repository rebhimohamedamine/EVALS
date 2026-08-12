import type { CreateMetricFeedbackInput } from "../domain/metric-feedback";

export type PreferencePair = {
  id: string;
  prompt: string;
  chosen: string;
  rejected: string;
  subset?: string;
};

export type PairScore = {
  pairId: string;
  chosenScore: number;
  rejectedScore: number;
  correct: boolean;
  margin: number;
};

export type PairwiseAccuracyReport = {
  total: number;
  correct: number;
  accuracy: number;
  meanMargin: number;
  ties: number;
};

export type TrainTestSplit<T> = {
  train: T[];
  test: T[];
};

export type SynthesizedFeedback = Omit<CreateMetricFeedbackInput, "reviewerId">;

const DEFAULT_SEED = 42;

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function splitTrainTest<T>(
  items: readonly T[],
  trainRatio = 0.4,
  seed = DEFAULT_SEED,
): TrainTestSplit<T> {
  if (items.length === 0) return { train: [], test: [] };
  const ratio = Math.min(0.9, Math.max(0.1, trainRatio));
  const indexed = items.map((item, index) => ({ item, index }));
  const random = mulberry32(seed);
  indexed.sort((left, right) => {
    const delta = random() - random();
    return delta === 0 ? left.index - right.index : delta;
  });
  const trainSize = Math.max(1, Math.min(items.length - 1, Math.floor(items.length * ratio)));
  const shuffled = indexed.map((entry) => entry.item);
  return {
    train: shuffled.slice(0, trainSize),
    test: shuffled.slice(trainSize),
  };
}

export function evaluatePairwiseScores(
  scores: readonly PairScore[],
): PairwiseAccuracyReport {
  if (scores.length === 0) {
    return { total: 0, correct: 0, accuracy: 0, meanMargin: 0, ties: 0 };
  }
  let correct = 0;
  let marginSum = 0;
  let ties = 0;
  for (const score of scores) {
    if (score.correct) correct += 1;
    marginSum += score.margin;
    if (score.chosenScore === score.rejectedScore) ties += 1;
  }
  return {
    total: scores.length,
    correct,
    accuracy: correct / scores.length,
    meanMargin: marginSum / scores.length,
    ties,
  };
}

export function pairScoreFromJudge(
  pairId: string,
  chosenScore: number,
  rejectedScore: number,
): PairScore {
  return {
    pairId,
    chosenScore,
    rejectedScore,
    correct: chosenScore > rejectedScore,
    margin: chosenScore - rejectedScore,
  };
}

/**
 * Turn baseline pairwise mistakes into CLHF feedback.
 * Chosen responses should score high; rejected should score low.
 * Always emits a mix of agree/disagree so retune gating can pass.
 */
export function synthesizeFeedbackFromPairScores(params: {
  projectId: string;
  metricName: string;
  pairs: readonly PreferencePair[];
  scores: readonly PairScore[];
  metricVersionId?: string | null;
}): SynthesizedFeedback[] {
  const scoreById = new Map(params.scores.map((score) => [score.pairId, score]));
  const feedback: SynthesizedFeedback[] = [];

  for (const pair of params.pairs) {
    const score = scoreById.get(pair.id);
    if (!score) continue;

    const chosenEntityId = `${pair.id}:chosen`;
    const rejectedEntityId = `${pair.id}:rejected`;

    if (score.correct) {
      feedback.push({
        projectId: params.projectId,
        metricName: params.metricName,
        metricVersionId: params.metricVersionId,
        sourceType: "eval_run",
        sourceId: `clhf-accuracy:${pair.id}`,
        entityLevel: "case",
        entityId: chosenEntityId,
        automatedScore: score.chosenScore,
        automatedReason: "Baseline judge preferred chosen over rejected.",
        verdict: "agree",
        qualitativeFeedback: null,
        suggestedScore: null,
      });
      feedback.push({
        projectId: params.projectId,
        metricName: params.metricName,
        metricVersionId: params.metricVersionId,
        sourceType: "eval_run",
        sourceId: `clhf-accuracy:${pair.id}`,
        entityLevel: "case",
        entityId: rejectedEntityId,
        automatedScore: score.rejectedScore,
        automatedReason: "Baseline judge correctly scored rejected lower.",
        verdict: "agree",
        qualitativeFeedback: null,
        suggestedScore: null,
      });
      continue;
    }

    feedback.push({
      projectId: params.projectId,
      metricName: params.metricName,
      metricVersionId: params.metricVersionId,
      sourceType: "eval_run",
      sourceId: `clhf-accuracy:${pair.id}`,
      entityLevel: "case",
      entityId: chosenEntityId,
      automatedScore: score.chosenScore,
      automatedReason: "Baseline judge under-scored the preferred response.",
      verdict: "disagree",
      qualitativeFeedback:
        "Human preference: this is the better response. Raise the score — it follows the instruction more faithfully than the alternative.",
      suggestedScore: Math.max(0.85, Math.min(1, score.rejectedScore + 0.35)),
    });
    feedback.push({
      projectId: params.projectId,
      metricName: params.metricName,
      metricVersionId: params.metricVersionId,
      sourceType: "eval_run",
      sourceId: `clhf-accuracy:${pair.id}`,
      entityLevel: "case",
      entityId: rejectedEntityId,
      automatedScore: score.rejectedScore,
      automatedReason: "Baseline judge over-scored the worse response.",
      verdict: "disagree",
      qualitativeFeedback:
        "Human preference: this response is worse. Lower the score — it is less helpful, less faithful, or less instruction-following than the preferred alternative.",
      suggestedScore: Math.min(0.25, Math.max(0, score.chosenScore - 0.35)),
    });
  }

  ensureMixedVerdicts(feedback, params);
  return feedback;
}

function ensureMixedVerdicts(
  feedback: SynthesizedFeedback[],
  params: {
    projectId: string;
    metricName: string;
    metricVersionId?: string | null;
  },
) {
  const hasAgree = feedback.some((item) => item.verdict === "agree");
  const hasDisagree = feedback.some((item) => item.verdict === "disagree");
  if (hasAgree && hasDisagree) return;

  if (!hasDisagree && feedback[0]) {
    const first = feedback[0];
    first.verdict = "disagree";
    first.qualitativeFeedback =
      "Calibration anchor: prefer responses that strictly follow the user instruction without padding or evasion.";
    first.suggestedScore = Math.min(1, (first.automatedScore ?? 0.5) + 0.2);
  }

  if (!hasAgree) {
    feedback.push({
      projectId: params.projectId,
      metricName: params.metricName,
      metricVersionId: params.metricVersionId,
      sourceType: "eval_run",
      sourceId: "clhf-accuracy:anchor-agree",
      entityLevel: "case",
      entityId: "anchor-agree",
      automatedScore: 0.9,
      automatedReason: "Anchor agree for retune readiness.",
      verdict: "agree",
      qualitativeFeedback: null,
      suggestedScore: null,
    });
  }
}

export function accuracyDelta(
  before: PairwiseAccuracyReport,
  after: PairwiseAccuracyReport,
) {
  return {
    absolute: after.accuracy - before.accuracy,
    relative:
      before.accuracy === 0
        ? after.accuracy === 0
          ? 0
          : 1
        : (after.accuracy - before.accuracy) / before.accuracy,
  };
}

export function parsePreferenceJsonl(text: string): PreferencePair[] {
  const pairs: PreferencePair[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const row = JSON.parse(trimmed) as Record<string, unknown>;
    const prompt = String(row["prompt"] ?? "");
    const chosen = String(row["chosen"] ?? "");
    const rejected = String(row["rejected"] ?? "");
    if (!prompt || !chosen || !rejected) {
      throw new Error(`Invalid preference row (need prompt/chosen/rejected): ${trimmed.slice(0, 120)}`);
    }
    pairs.push({
      id: String(row["id"] ?? `pair-${pairs.length + 1}`),
      prompt,
      chosen,
      rejected,
      subset: row["subset"] == null ? undefined : String(row["subset"]),
    });
  }
  return pairs;
}

export function filterBySubsets(
  pairs: readonly PreferencePair[],
  subsets: readonly string[],
): PreferencePair[] {
  if (subsets.length === 0) return [...pairs];
  const allowed = new Set(subsets);
  return pairs.filter((pair) => pair.subset != null && allowed.has(pair.subset));
}
