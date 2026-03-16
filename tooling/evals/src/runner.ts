import { readdirSync, writeFileSync, readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { runRegistry, resetRegistry, type RunResult } from './index';
import { HTML_TEMPLATE } from './report-template';

function findEvalFiles(dir: string): string[] {
  const out: string[] = [];
  const base = resolve(process.cwd(), dir);
  function walk(d: string): void {
    try {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const full = join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith('.eval.ts') || e.name.endsWith('.eval.mts'))
          out.push(full);
      }
    } catch {
      // ignore
    }
  }
  walk(base);
  return out;
}

async function main(): Promise<void> {
  const projectCwd = process.env.EVALS_CWD ?? process.argv[2];
  const pathArg = process.env.EVALS_PATH ?? process.argv[3] ?? '__evals__';
  const onlyReport = process.env.ONLY_REPORT === 'true';

  if (projectCwd) process.chdir(projectCwd);

  const allResults: RunResult[] = [];
  let totalFailed = 0;

  if (!onlyReport) {
    const files = findEvalFiles(pathArg);
    if (files.length === 0) {
      console.error(`No eval files found under ${pathArg}`);
      process.exit(1);
    }

    type Catalog = {
      [model: string]: {
        inputUsdPer1M: number;
        outputUsdPer1M: number;
      };
    };

    let catalog: Catalog | null = null;
    async function fetchModelsDevCatalog(): Promise<Catalog> {
      if (catalog) return catalog;
      const res = await fetch('https://models.dev/api.json');
      if (!res.ok) throw new Error(`Failed to fetch models catalog: ${res.status}`);
      const raw = (await res.json()) as {
        models?: Array<{
          name: string;
          pricing?: { input?: number; output?: number };
        }>;
      };
      const map: Catalog = {};
      for (const m of raw.models ?? []) {
        if (!m.name) continue;
        map[m.name] = {
          inputUsdPer1M: (m.pricing?.input ?? 0) * 1_000_000,
          outputUsdPer1M: (m.pricing?.output ?? 0) * 1_000_000,
        };
      }
      catalog = map;
      return catalog;
    }

    for (const file of files) {
      resetRegistry();
      await import(pathToFileURL(file).href);
      const { results, failed } = await runRegistry();

      const modelsCatalog = await fetchModelsDevCatalog();

      for (const result of results) {
        if (result.model && result.usage) {
          const usage = result.usage as {
            inputTokens?: number;
            outputTokens?: number;
            reasoningTokens?: number;
            cachedInputTokens?: number;
          };
          const pricing = modelsCatalog[result.model];
          const inputCost =
            pricing?.inputUsdPer1M && usage.inputTokens
              ? (pricing.inputUsdPer1M * usage.inputTokens) / 1_000_000
              : 0;
          const outputCost =
            pricing?.outputUsdPer1M && usage.outputTokens
              ? (pricing.outputUsdPer1M * usage.outputTokens) / 1_000_000
              : 0;
          const cost = inputCost + outputCost;
          result.costs = {
            inputUSD: inputCost,
            outputUSD: outputCost,
            totalUSD: cost,
          };
        }
      }

      allResults.push(...results);
      totalFailed += failed;
    }
  }

  const outputDir = join(process.cwd(), 'evals');
  // ensure directory exists
  try {
    readdirSync(outputDir);
  } catch {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(outputDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (!onlyReport) {
    writeFileSync(
      join(outputDir, `eval-results-${timestamp}.json`),
      JSON.stringify(allResults, null, 2),
    );
  }

  // Generate Manifest
  const allFiles = readdirSync(outputDir)
    .filter(
      (f) => f.startsWith('eval-results-') && f.endsWith('.json'),
    )
    .sort()
    .reverse();

  writeFileSync(
    join(outputDir, 'manifest.json'),
    JSON.stringify(allFiles, null, 2),
  );

  // Read and prepare component source files
  const evalsDir = resolve(fileURLToPath(import.meta.url), '../..');
  const componentsDir = join(evalsDir, 'src/report');

  const getSource = (name: string) =>
    readFileSync(join(componentsDir, `${name}.ts`), 'utf-8')
      .replace(/import .* from .*/g, '')
      .replace(/export /g, '');

  const evalResultCardSource = getSource('EvalResultCard');
  const evalInsightsSource = getSource('EvalInsights');
  const evalReportSource = getSource('EvalReport');

  // Write HTML Report with injected components
  const finalHtml = HTML_TEMPLATE.replace(
    '/* EVAL_RESULT_CARD_SOURCE */',
    evalResultCardSource,
  ).replace(
    '/* EVAL_INSIGHTS_SOURCE */',
    evalInsightsSource,
  ).replace('/* EVAL_REPORT_SOURCE */', evalReportSource);

  writeFileSync(join(outputDir, 'index.html'), finalHtml);

  if (totalFailed > 0) process.exit(1);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
