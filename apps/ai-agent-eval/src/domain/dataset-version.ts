import type { Dataset, DatasetExample } from "./evaluation";

/**
 * listExamples(datasetId) (both the JSON-file and Postgres repositories)
 * filters only by dataset id, never by version — every re-upload/re-import
 * leaves its examples in place and all of them come back together. A
 * benchmark re-imported 12 times over time looks like 12x its real size.
 * currentVersionId is exactly the field meant to distinguish "the dataset
 * right now" from its history; this is the one place that actually applies
 * it. When currentVersionId is null (never explicitly versioned), every
 * example is kept — there's no stale history to exclude.
 */
export function filterToCurrentVersion(
  dataset: Dataset,
  examples: DatasetExample[],
): DatasetExample[] {
  if (dataset.currentVersionId === null) return examples;
  return examples.filter((example) => example.versionId === dataset.currentVersionId);
}
