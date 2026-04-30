import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  generateSyntheticCaseCandidates,
  getSyntheticTargetCounts,
} from './case-generator';
import { attachGoldenInsights } from './insight-generator';
import { buildSyntheticSchemaAndSqlite } from './schema-builder';
import { validateSyntheticCases } from './sql-validator';
import type {
  SyntheticBenchmarkDataset,
  SyntheticBenchmarkCase,
  SyntheticDifficulty,
  SyntheticGenerationOptions,
} from './types';

function normalizeDomain(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized.length > 0 ? normalized : 'synthetic_domain';
}

function withDefaults(options: SyntheticGenerationOptions): SyntheticGenerationOptions {
  const domain = normalizeDomain(options.domain);
  const outputRoot = resolve(options.outputRoot);

  return {
    ...options,
    domain,
    outputRoot,
    seed: options.seed ?? 42,
  };
}

export type SyntheticPipelineOutput = {
  dataset: SyntheticBenchmarkDataset;
  datasetPath: string;
  sqlitePath: string;
  casesPath: string;
};

export async function generateSyntheticDataset(
  options: SyntheticGenerationOptions,
): Promise<SyntheticPipelineOutput> {
  const resolved = withDefaults(options);
  const domainDir = resolve(resolved.outputRoot, resolved.domain);
  const sqlitePath = resolve(domainDir, `${resolved.domain}.sqlite`);
  const datasetPath = resolve(domainDir, `${resolved.domain}.dataset.json`);
  const casesPath = resolve(domainDir, `${resolved.domain}.cases.json`);

  const schema = await buildSyntheticSchemaAndSqlite({
    options: resolved,
    sqlitePath,
  });

  const candidateCases = await generateSyntheticCaseCandidates({
    schema,
    options: resolved,
  });

  let validatedCases = await validateSyntheticCases({
    sqlitePath,
    candidates: candidateCases,
  });

  const targetCounts = getSyntheticTargetCounts(resolved);
  const countsByDifficulty = (
    cases: SyntheticBenchmarkCase[],
  ): Record<SyntheticDifficulty, number> => ({
    easy: cases.filter((item) => item.difficulty === 'easy').length,
    medium: cases.filter((item) => item.difficulty === 'medium').length,
    hard: cases.filter((item) => item.difficulty === 'hard').length,
    ambiguous: cases.filter((item) => item.difficulty === 'ambiguous').length,
    adversarial: cases.filter((item) => item.difficulty === 'adversarial').length,
  });

  const currentCounts = countsByDifficulty(validatedCases);
  const hasMissing = (
    Object.keys(targetCounts) as SyntheticDifficulty[]
  ).some((difficulty) => currentCounts[difficulty] < targetCounts[difficulty]);

  if (hasMissing) {
    const fallbackCandidates = await generateSyntheticCaseCandidates({
      schema,
      options: resolved,
      forceFallback: true,
    });
    const fallbackValidated = await validateSyntheticCases({
      sqlitePath,
      candidates: fallbackCandidates,
    });

    const merged = [...validatedCases];
    const seen = new Set(merged.map((item) => item.id));
    const mergedCounts = countsByDifficulty(merged);

    for (const fallbackCase of fallbackValidated) {
      const required = targetCounts[fallbackCase.difficulty];
      if (mergedCounts[fallbackCase.difficulty] >= required) continue;
      let id = fallbackCase.id;
      if (seen.has(id)) {
        let suffix = 1;
        while (seen.has(`${id}__fallback${suffix}`)) {
          suffix += 1;
        }
        id = `${id}__fallback${suffix}`;
      }
      merged.push({
        ...fallbackCase,
        id,
      });
      seen.add(id);
      mergedCounts[fallbackCase.difficulty] += 1;
    }

    validatedCases = merged;
  }

  const enrichedCases = await attachGoldenInsights({
    options: resolved,
    cases: validatedCases,
  });

  const dataset: SyntheticBenchmarkDataset = {
    version: 'synthetic-v2',
    domain: resolved.domain,
    createdAt: new Date().toISOString(),
    schema,
    datasource: {
      dbId: resolved.domain,
      rootDir: resolved.outputRoot,
      sqlitePath,
      datasourceId: `synthetic-${resolved.domain}`,
      datasourceName: `synthetic-${resolved.domain}`,
      datasourceProvider: 'duckdb',
      datasourceDriver: 'duckdb.default',
      datasourceKind: 'embedded',
      datasourceConfig: {
        database: resolve(
          process.cwd(),
          '.tmp',
          'internal-agent',
          'bird-single-turn',
          `${resolved.domain}.duckdb`,
        ),
      },
    },
    cases: enrichedCases,
  };

  mkdirSync(domainDir, { recursive: true });
  writeFileSync(datasetPath, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8');
  writeFileSync(casesPath, `${JSON.stringify(dataset.cases, null, 2)}\n`, 'utf8');

  return {
    dataset,
    datasetPath,
    sqlitePath,
    casesPath,
  };
}
