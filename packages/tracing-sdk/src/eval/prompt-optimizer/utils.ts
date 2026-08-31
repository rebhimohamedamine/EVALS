import type { Golden } from "./types";
import type { Random } from "./random";

/**
 * Split goldens into feedback + Pareto validation (DeepEval `split_goldens`).
 * Always leaves ≥1 feedback example when total ≥ 2.
 */
export function splitGoldens(
  goldens: readonly Golden[],
  paretoSize: number,
  random: Random,
): { dFeedback: Golden[]; dPareto: Golden[] } {
  if (paretoSize < 0) {
    throw new Error("paretoSize must be >= 0");
  }
  const total = goldens.length;
  if (total === 0) return { dFeedback: [], dPareto: [] };
  if (total === 1) return { dFeedback: [], dPareto: [...goldens] };

  const chosenSize = Math.min(paretoSize, total - 1);
  const indices = random.shuffle([...Array(total).keys()]);
  const paretoIndexSet = new Set(indices.slice(0, chosenSize));

  const dPareto: Golden[] = [];
  const dFeedback: Golden[] = [];
  for (let i = 0; i < total; i += 1) {
    if (paretoIndexSet.has(i)) dPareto.push(goldens[i]!);
    else dFeedback.push(goldens[i]!);
  }
  return { dFeedback, dPareto };
}

export function meanOfAll(scores: readonly number[]): number {
  if (scores.length === 0) return 0;
  return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

/** Sample `minibatchSize` (clamped) items with replacement — DeepEval GEPA. */
export function drawMinibatch(
  items: readonly Golden[],
  minibatchSize: number,
  random: Random,
): Golden[] {
  if (items.length === 0) return [];
  const size = Math.min(minibatchSize, items.length);
  const batch: Golden[] = [];
  for (let i = 0; i < size; i += 1) {
    batch.push(items[random.int(items.length)]!);
  }
  return batch;
}

export function promptsEquivalent(
  left: {
    textTemplate?: string;
    messagesTemplate?: Array<{ role: string; content: string }>;
  },
  right: {
    textTemplate?: string;
    messagesTemplate?: Array<{ role: string; content: string }>;
  },
): boolean {
  const leftIsList = Boolean(left.messagesTemplate);
  const rightIsList = Boolean(right.messagesTemplate);
  if (leftIsList !== rightIsList) return false;

  if (leftIsList) {
    const a = left.messagesTemplate ?? [];
    const b = right.messagesTemplate ?? [];
    if (a.length !== b.length) return false;
    return a.every((message, index) => {
      const other = b[index]!;
      return (
        message.role === other.role &&
        (message.content ?? "").trim() === (other.content ?? "").trim()
      );
    });
  }

  return (left.textTemplate ?? "").trim() === (right.textTemplate ?? "").trim();
}

/** Simple bigram Dice similarity for near-duplicate instruction filtering. */
export function sequenceSimilarity(a: string, b: string): number {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left && !right) return 1;
  if (!left || !right) return 0;
  if (left === right) return 1;
  const grams = (text: string) => {
    const set = new Set<string>();
    for (let i = 0; i < text.length - 1; i += 1) set.add(text.slice(i, i + 2));
    return set;
  };
  const A = grams(left);
  const B = grams(right);
  let overlap = 0;
  for (const g of A) if (B.has(g)) overlap += 1;
  return (2 * overlap) / (A.size + B.size);
}
