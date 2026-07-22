export type SetF1Result = {
  precision: number;
  recall: number;
  f1: number;
  truePositives: string[];
  predictedOnly: string[];
  goldOnly: string[];
};

/**
 * Precision/recall/F1 over two sets of canonical identifiers (tables, `table.column`
 * columns, join-key pairs, or predicates). Both empty is a trivial full match (1/1/1);
 * one empty and the other not is a total miss (0/0/0) rather than an undefined ratio.
 */
export function computeSetF1(predicted: Set<string>, gold: Set<string>): SetF1Result {
  const truePositives = [...predicted].filter((item) => gold.has(item)).sort();
  const predictedOnly = [...predicted].filter((item) => !gold.has(item)).sort();
  const goldOnly = [...gold].filter((item) => !predicted.has(item)).sort();

  if (predicted.size === 0 && gold.size === 0) {
    return { precision: 1, recall: 1, f1: 1, truePositives, predictedOnly, goldOnly };
  }

  const precision = predicted.size === 0 ? 0 : truePositives.length / predicted.size;
  const recall = gold.size === 0 ? 0 : truePositives.length / gold.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return { precision, recall, f1, truePositives, predictedOnly, goldOnly };
}
