export type RunCompleteness = {
  totalCases: number;
  completedCases: number;
  isComplete: boolean;
};

/**
 * Whether a run actually covers its whole dataset — set-coverage of example
 * ids, not just a count comparison (a case rerun twice shouldn't look like
 * two cases covered) and not run.status, which a killed process never moves
 * off "running". This is the one thing safe to gate comparisons on: a run
 * stuck at status "running" forever after being killed still resolves to
 * isComplete: false here, same as a run that's genuinely still executing.
 */
export function computeRunCompleteness(
  datasetExampleIds: Iterable<string>,
  resultExampleIds: Iterable<string>,
): RunCompleteness {
  const allIds = new Set(datasetExampleIds);
  const resultIds = new Set(resultExampleIds);
  const completedCases = [...allIds].filter((id) => resultIds.has(id)).length;
  return {
    totalCases: allIds.size,
    completedCases,
    isComplete: allIds.size > 0 && completedCases === allIds.size,
  };
}
