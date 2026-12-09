// Keys the SDKs read back in `EvalDataset.pull()` (TS and Python).
export const DATASET_HELPERS_KEY = "__v2_helpers";
export const DATASET_EXPECTED_TOOLS_KEY = "__v2_expectedTools";

export function packExampleMetadata(example: {
  metadata?: Record<string, unknown>;
  helpers?: Record<string, unknown>;
  expectedTools?: unknown[];
}): Record<string, unknown> | undefined {
  const { metadata, helpers, expectedTools } = example;
  if (!helpers && !expectedTools) return metadata;

  return {
    ...(metadata ?? {}),
    ...(helpers ? { [DATASET_HELPERS_KEY]: JSON.stringify(helpers) } : {}),
    ...(expectedTools
      ? { [DATASET_EXPECTED_TOOLS_KEY]: JSON.stringify(expectedTools) }
      : {}),
  };
}
