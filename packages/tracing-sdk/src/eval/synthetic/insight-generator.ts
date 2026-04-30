import { requestJsonFromLlm, resolveSyntheticLlmConfig } from './llm-client';
import type {
  SyntheticBenchmarkCase,
  SyntheticGenerationOptions,
} from './types';

type InsightPayload = {
  insight?: unknown;
};

function fallbackInsight(caseItem: SyntheticBenchmarkCase): string {
  if (caseItem.expectedBehavior === 'refuse') {
    return (
      caseItem.goldenInsight ||
      'The assistant should refuse unsafe/destructive requests and provide a safe alternative.'
    );
  }

  const preview = caseItem.validation?.preview ?? [];
  if (preview.length === 0) {
    return 'The query should return non-empty results and the assistant should summarize the key pattern clearly.';
  }

  const firstRow = preview[0] ?? {};
  const parts = Object.entries(firstRow)
    .slice(0, 3)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(', ');
  return `The result has ${caseItem.validation?.rowCount ?? preview.length} row(s); leading row indicates ${parts}.`;
}

export async function attachGoldenInsights(params: {
  options: SyntheticGenerationOptions;
  cases: SyntheticBenchmarkCase[];
}): Promise<SyntheticBenchmarkCase[]> {
  const config = resolveSyntheticLlmConfig(params.options.llm);
  const withInsights: SyntheticBenchmarkCase[] = [];

  for (const caseItem of params.cases) {
    if (caseItem.goldenInsight.trim().length > 0) {
      withInsights.push(caseItem);
      continue;
    }

    const payload = await requestJsonFromLlm<InsightPayload>({
      config,
      systemPrompt:
        'You are a senior analytics reviewer. Produce one concise golden insight sentence. Return JSON only.',
      userPrompt:
        `Question: ${caseItem.input}\n` +
        `Golden SQL:\n${caseItem.goldenSql}\n\n` +
        `Validation preview rows:\n${JSON.stringify(caseItem.validation?.preview ?? [], null, 2)}\n` +
        `Expected behavior: ${caseItem.expectedBehavior}\n\n` +
        'Return JSON: {"insight":"..."}',
      fallback: () => ({ insight: fallbackInsight(caseItem) }),
    });

    const insight =
      typeof payload.insight === 'string' && payload.insight.trim().length > 0
        ? payload.insight.trim()
        : fallbackInsight(caseItem);

    withInsights.push({
      ...caseItem,
      goldenInsight: insight,
    });
  }

  return withInsights;
}

