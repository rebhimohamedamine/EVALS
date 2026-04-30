import { EvalClient } from './eval-client';
import type {
  EvalCase,
  EvalCaseResult,
  EvalSuiteOptions,
  EvalSuiteResult,
  InlineOutput,
  MetricScore,
  EvalEvidenceResolver,
} from './types';
import { extractSqlFromText } from './sql-extract';

// ─── Colour helpers (ANSI, graceful fallback) ─────────────────────────────────

const NO_COLOR = typeof process !== 'undefined' && (process.env.NO_COLOR || !process.stdout?.isTTY);

function green(s: string) { return NO_COLOR ? s : `\x1b[32m${s}\x1b[0m`; }
function red(s: string) { return NO_COLOR ? s : `\x1b[31m${s}\x1b[0m`; }
function yellow(s: string) { return NO_COLOR ? s : `\x1b[33m${s}\x1b[0m`; }
function bold(s: string) { return NO_COLOR ? s : `\x1b[1m${s}\x1b[0m`; }
function dim(s: string) { return NO_COLOR ? s : `\x1b[2m${s}\x1b[0m`; }

// ─── Printing ─────────────────────────────────────────────────────────────────

function printHeader(suiteName: string, datasetName: string): void {
  console.log('');
  console.log(bold(`  ${suiteName}`));
  console.log(dim(`  dataset: ${datasetName}`));
  console.log('');
}

// Max chars shown for agent output / golden / extracted SQL in the terminal.
// Set EVAL_OUTPUT_CHARS=0 for unlimited output (all lines printed).
// Set EVAL_OUTPUT_CHARS=N to cap at N characters.
// Default: 300 — enough to show a full SQL query without clipping.
const _rawOutputChars = Number(process.env['EVAL_OUTPUT_CHARS'] ?? 300);
const MAX_OUTPUT_CHARS =
  Number.isFinite(_rawOutputChars) && _rawOutputChars >= 0 ? _rawOutputChars : 300;
const UNLIMITED = MAX_OUTPUT_CHARS === 0;

function printOutput(label: string, text: string): void {
  const t = text.trimEnd();
  if (UNLIMITED || t.length <= MAX_OUTPUT_CHARS) {
    // Short enough — print on the same line, collapsing newlines to spaces
    console.log(`    ${dim(label)} ${t.replace(/\n/g, ' ')}`);
  } else {
    // Too long — print label alone, then every line indented
    console.log(`    ${dim(label)}`);
    for (const line of t.split('\n')) {
      console.log(`      ${line}`);
    }
  }
}

function printCaseResult(result: EvalCaseResult): void {
  const icon = result.error ? red('✗') : result.passed ? green('✓') : red('✗');
  const scoreLabel = result.error
    ? ''
    : ` ${dim('(')}${result.score >= 0.8 ? green(result.score.toFixed(2)) : result.score >= 0.5 ? yellow(result.score.toFixed(2)) : red(result.score.toFixed(2))}${dim(')')}`;
  console.log(`  ${icon} ${bold(result.id)}${scoreLabel}`);

  if (result.error) {
    console.log(`    ${red('Error:')} ${result.error}`);
    return;
  }

  // Agent output (always shown; EVAL_OUTPUT_CHARS=0 for unlimited)
  if (result.generatedOutput) {
    printOutput('Output:', result.generatedOutput);
  }

  if (result.extractedOutput && result.extractedOutput !== result.generatedOutput) {
    printOutput('Extracted SQL:', result.extractedOutput);
  }

  // Golden output (only shown on failure, for comparison)
  if (!result.passed && result.groundTruth) {
    printOutput('Expected:', result.groundTruth);
  }

  // Metrics
  for (const m of result.metrics) {
    const isBoolean = m.score === 0 || m.score === 1;
    const scoreStr = isBoolean
      ? m.passed ? green('PASS') : red('FAIL')
      : m.score >= 0.8 ? green(m.score.toFixed(2)) : m.score >= 0.5 ? yellow(m.score.toFixed(2)) : red(m.score.toFixed(2));
    const customTag = m.category === 'custom' ? dim(' [custom]') : '';
    console.log(`    ${dim((m.name ?? '(unknown)').padEnd(32))} ${scoreStr}${customTag}`);
  }
}


function printSummary(result: EvalSuiteResult): void {
  const { total, passed, failed, avgScore } = result.summary;
  const icon = failed === 0 ? green('✓') : red('✗');
  console.log('');
  console.log(
    `  ${icon} ${bold('Summary')}  ${green(String(passed))}/${total} passed · avg score ${avgScore >= 0.8 ? green(avgScore.toFixed(3)) : yellow(avgScore.toFixed(3))}`,
  );
  console.log(dim(`  Results → ${result.runId ? `run ${result.runId}` : 'n/a'}`));
  console.log('');
}

function isSqlLikeCase(datasetName: string, input: string, groundTruth: string): boolean {
  return datasetName.startsWith('sql-') ||
    datasetName.includes('bird') ||
    /\b(sql|query)\b/i.test(input) ||
    /^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(groundTruth);
}

function parseConcurrency(
  explicit: number | undefined,
  envValue: string | undefined,
  fallback = 2,
): number {
  const fromExplicit = Number(explicit);
  if (Number.isFinite(fromExplicit) && fromExplicit > 0) {
    return Math.max(1, Math.floor(fromExplicit));
  }
  const fromEnv = Number(envValue);
  if (Number.isFinite(fromEnv) && fromEnv > 0) {
    return Math.max(1, Math.floor(fromEnv));
  }
  return fallback;
}

async function mapWithConcurrency<T, R>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const safeConcurrency = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let cursor = 0;

  const workers = Array.from({ length: safeConcurrency }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]!, index);
    }
  });

  await Promise.all(workers);
  return results;
}

async function resolveEvidence<T>(
  resolver: EvalEvidenceResolver<T> | undefined,
  generatedOutput: string,
  input: string,
): Promise<T | undefined> {
  if (!resolver) return undefined;
  if (typeof resolver === 'function') {
    return (resolver as (generatedOutput: string, input: string) => T | undefined | Promise<T | undefined>)(
      generatedOutput,
      input,
    );
  }
  return resolver;
}

// ─── evalSuite ────────────────────────────────────────────────────────────────

/**
 * Run a suite of evaluation cases against your agent, save results to the
 * qwery-eval backend, and print a summary table.
 *
 * @example
 * ```ts
 * import { evalSuite } from '@qwery/tracing-sdk/eval';
 *
 * await evalSuite('My Agent', {
 *   datasetName: 'my-agent-v1',
 *   metrics: { overall: ['string_similarity'] },
 *   cases: [
 *     {
 *       id: 'q1',
 *       input: 'What is 2+2?',
 *       groundTruth: '4',
 *       agent: async (input) => myAgent.run(input),
 *       customMetrics: [
 *         { name: 'mentions_four', fn: (out) => /\b4\b|four/i.test(out) ? 1 : 0 },
 *       ],
 *     },
 *   ],
 * });
 * ```
 */
export async function evalSuite(
  suiteName: string,
  options: EvalSuiteOptions,
): Promise<EvalSuiteResult> {
  const {
    baseUrl = 'http://localhost:4097',
    datasetName,
    projectId = process.env['EVAL_PROJECT_ID'],
    datasourceId =
      process.env['EVAL_DATASOURCE_ID']?.trim() || undefined,
    caseConcurrency,
    agentVersion = process.env['AGENT_VERSION'] ?? '1.0.0',
    metrics = { overall: ['string_similarity'] },
    cases,
  } = options;

  const maxCaseConcurrency = parseConcurrency(
    caseConcurrency,
    process.env['EVAL_CASE_CONCURRENCY'],
    1,
  );

  const client = new EvalClient(baseUrl);

  printHeader(suiteName, datasetName);

  // 1 — Find or create the dataset
  console.log(dim('  Creating / resolving dataset…'));
  const datasetId = await client.findOrCreateDataset(
    datasetName,
    `Created by evalSuite: ${suiteName}`,
    projectId,
  );

  // 2 — Upload examples (one call; server deduplicates by dataset + input hash if needed)
  console.log(dim('  Uploading examples…'));
  const exampleIds = await client.uploadExamples(
    datasetId,
    cases.map((c) => ({
      input: c.input,
      groundTruth: resolveGroundTruth(c),
      metadata: {
        caseId: c.id,
        ...(c.metadata ?? {}),
        ...(datasourceId ? { datasourceId } : {}),
      },
    })),
  );

  // 3 — Start an evaluation run
  const runId = await client.startRun({ datasetId, agentVersion, metrics });
  console.log(dim(`  Run ${runId} started`));
  console.log('');

  // 4 — Run all agent functions concurrently, capturing latency per case
  const agentOutputs = await mapWithConcurrency(
    cases,
    maxCaseConcurrency,
    async (c) => {
      const t0 = Date.now();
      try {
        const output = await c.agent(c.input);
        return { ok: true as const, output, durationMs: Date.now() - t0 };
      } catch (err) {
        return { ok: false as const, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - t0 };
      }
    },
  );

  // 5 — Evaluate custom metrics client-side
  const inlineOutputs: InlineOutput[] = await Promise.all(
    cases.map(async (c, i) => {
      const agentResult = agentOutputs[i]!;
      const exampleId = exampleIds[i]!;
      const groundTruth = resolveGroundTruth(c);

      if (!agentResult.ok) {
        return { exampleId, generatedOutput: '', customMetrics: [] };
      }

      const customScores: InlineOutput['customMetrics'] = [];
      for (const cm of c.customMetrics ?? []) {
        try {
          const raw = await cm.fn(agentResult.output, groundTruth);
          const score = Math.max(0, Math.min(1, raw));
          customScores.push({ name: cm.name, score, passed: score >= 0.8 });
        } catch {
          customScores.push({ name: cm.name, score: 0, passed: false, detail: 'metric fn threw' });
        }
      }

      // Extract SQL from the agent output when the suite is SQL-oriented:
      // either the dataset name signals SQL/benchmark, or the golden output itself is SQL.
      const isSqlCase = isSqlLikeCase(datasetName, c.input, groundTruth);
      const finalOutputForBackend = isSqlCase ? extractSqlFromText(agentResult.output) : agentResult.output;
      const trace = await resolveEvidence(c.trace, agentResult.output, c.input);
      const session = await resolveEvidence(c.session, agentResult.output, c.input);

      return {
        exampleId,
        generatedOutput: finalOutputForBackend,
        customMetrics: customScores,
        ...(trace ? { trace } : {}),
        ...(session ? { session } : {}),
      };
    }),
  );

  // 6 — POST to backend → built-in metrics scored server-side, merged, persisted
  const inlineResult = await client.executeInline(runId, inlineOutputs);

  // 7 — Merge per-case results with possible agent errors and print
  const caseResults: EvalCaseResult[] = cases.map((c, i) => {
    const agentResult = agentOutputs[i]!;
    const serverResult = inlineResult.results[i];
    const groundTruth = resolveGroundTruth(c);

    if (!agentResult.ok) {
      const result: EvalCaseResult = {
        id: c.id,
        input: c.input,
        generatedOutput: '',
        groundTruth,
        metrics: [],
        score: 0,
        passed: false,
        durationMs: agentResult.durationMs,
        error: agentResult.error,
      };
      printCaseResult(result);
      return result;
    }

    // The backend domain uses `metric` as the field name; SDK MetricScore expects `name`.
    const metrics: MetricScore[] = (serverResult?.metrics ?? []).map((m) => ({
      name: (m as unknown as { metric?: string; name?: string }).name ?? (m as unknown as { metric?: string }).metric ?? '(unknown)',
      category: m.category,
      score: m.score,
      passed: m.passed,
      ...(m.detail !== undefined ? { detail: m.detail } : {}),
    }));
    const score = serverResult?.score ?? 0;
    const passed = serverResult?.passed ?? false;
    const serverGeneratedOutput = serverResult?.generatedOutput ?? '';
    const serverGroundTruth = serverResult?.groundTruth ?? groundTruth;

    const isSqlCase = isSqlLikeCase(datasetName, c.input, groundTruth);
    const extractedSql = isSqlCase ? extractSqlFromText(agentResult.output) : undefined;
    const generatedOutput = serverGeneratedOutput || agentResult.output;

    const result: EvalCaseResult = {
      id: c.id,
      input: c.input,
      generatedOutput,
      extractedOutput: extractedSql !== agentResult.output ? extractedSql : undefined,
      groundTruth: serverGroundTruth,
      ...(serverResult?.actualTools ? { actualTools: serverResult.actualTools } : {}),
      metrics,
      score,
      passed,
      durationMs: agentResult.durationMs,
    };
    printCaseResult(result);
    return result;
  });

  const finalResult: EvalSuiteResult = {
    datasetId,
    runId,
    results: caseResults,
    summary: {
      total: inlineResult.total,
      passed: inlineResult.passed,
      failed: inlineResult.failed,
      avgScore: inlineResult.avgScore,
    },
  };

  printSummary(finalResult);
  return finalResult;
}

function resolveGroundTruth(c: EvalCase): string {
  const value = c.groundTruth.trim();
  if (!value) {
    throw new Error(`[evalSuite] Case "${c.id}" is missing groundTruth`);
  }
  return value;
}
