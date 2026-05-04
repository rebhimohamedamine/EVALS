import { generateSyntheticCaseCandidates } from '../case-generator';
import type {
  SyntheticBenchmarkCase,
  SyntheticGenerationOptions,
  SyntheticSchemaSpec,
} from '../types';

export async function generateFromScratchCases(params: {
  schema: SyntheticSchemaSpec;
  options: SyntheticGenerationOptions;
  forceFallback?: boolean;
}): Promise<SyntheticBenchmarkCase[]> {
  const cases = await generateSyntheticCaseCandidates({
    schema: params.schema,
    options: params.options,
    forceFallback: params.forceFallback,
  });

  return cases.map((caseItem) => ({
    ...caseItem,
    source: {
      method: 'from_scratch',
      ...caseItem.source,
    },
  }));
}

