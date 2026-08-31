import { EvalClient } from "./eval-client";
import type {
  EvalCase,
  EvalCaseResult,
  EvalSuiteOptions,
  EvalSuiteResult,
  EvalEvidenceResolver,
  InlineOutput,
  MetricScore,
} from "./types";
import { extractSqlFromText } from "./sql-extract";
import { inferSourceCommand } from "./infer-source-command";

// ─── Colour helpers (ANSI, graceful fallback) ─────────────────────────────────

const NO_COLOR =
  typeof process !== "undefined" &&
  (process.env.NO_COLOR || !process.stdout?.isTTY);

function green(s: string) {
  return NO_COLOR ? s : `\x1b[32m${s}\x1b[0m`;
}
function red(s: string) {
  return NO_COLOR ? s : `\x1b[31m${s}\x1b[0m`;
}
function yellow(s: string) {
  return NO_COLOR ? s : `\x1b[33m${s}\x1b[0m`;
}
function bold(s: string) {
  return NO_COLOR ? s : `\x1b[1m${s}\x1b[0m`;
}
function dim(s: string) {
  return NO_COLOR ? s : `\x1b[2m${s}\x1b[0m`;
}

// ─── Printing ─────────────────────────────────────────────────────────────────

function printHeader(suiteName: string, datasetName: string): void {
  console.log("");
  console.log(bold(`  ${suiteName}`));
  console.log(dim(`  dataset: ${datasetName}`));
  console.log("");
}

// Max chars shown for agent output / golden / extracted SQL in the terminal.
// Set EVAL_OUTPUT_CHARS=0 for unlimited output (all lines printed).
// Set EVAL_OUTPUT_CHARS=N to cap at N characters.
// Default: 300 — enough to show a full SQL query without clipping.
const _rawOutputChars = Number(process.env["EVAL_OUTPUT_CHARS"] ?? 300);
const MAX_OUTPUT_CHARS =
  Number.isFinite(_rawOutputChars) && _rawOutputChars >= 0
    ? _rawOutputChars
    : 300;
const UNLIMITED = MAX_OUTPUT_CHARS === 0;
const SHOW_SQL_DEBUG = process.env["EVAL_DEBUG_SQL"] === "1";

function printOutput(label: string, text: string): void {
  const t = text.trimEnd();
  if (UNLIMITED || t.length <= MAX_OUTPUT_CHARS) {
    // Short enough — print on the same line, collapsing newlines to spaces
    console.log(`    ${dim(label)} ${t.replace(/\n/g, " ")}`);
  } else {
    // Too long — print label alone, then every line indented
    console.log(`    ${dim(label)}`);
    for (const line of t.split("\n")) {
      console.log(`      ${line}`);
    }
  }
}

function printCaseResult(result: EvalCaseResult): void {
  const icon = result.error ? red("✗") : result.passed ? green("✓") : red("✗");
  const scoreLabel = result.error
    ? ""
    : ` ${dim("(")}${result.score >= 0.8 ? green(result.score.toFixed(2)) : result.score >= 0.5 ? yellow(result.score.toFixed(2)) : red(result.score.toFixed(2))}${dim(")")}`;
  console.log(`  ${icon} ${bold(result.id)}${scoreLabel}`);

  if (result.error) {
    console.log(`    ${red("Error:")} ${result.error}`);
    return;
  }

  // Agent output (always shown; EVAL_OUTPUT_CHARS=0 for unlimited)
  if (result.generatedOutput) {
    printOutput("Output:", result.generatedOutput);
  }

  if (
    SHOW_SQL_DEBUG &&
    result.rawOutput &&
    result.rawOutput.trim() &&
    result.rawOutput !== result.generatedOutput
  ) {
    printOutput("Raw Output:", result.rawOutput);
  }

  if (
    result.extractedOutput &&
    result.extractedOutput !== result.generatedOutput
  ) {
    printOutput("Generated SQL:", result.extractedOutput);
  }

  if (typeof result.sqlExecutionTimeMs === "number") {
    console.log(
      `    ${dim("SQL exec ms:")} ${result.sqlExecutionTimeMs.toFixed(2)}`,
    );
  }

  if (result.tokenUsage) {
    console.log(
      `    ${dim("Tokens:")} in=${result.tokenUsage.inputTokens} out=${result.tokenUsage.outputTokens} total=${result.tokenUsage.totalTokens}`,
    );
  }

  // Golden output (only shown on failure, for comparison)
  if (!result.passed && result.groundTruth) {
    printOutput("Expected:", result.groundTruth);
  }

  // Metrics
  for (const m of result.metrics) {
    const isBoolean = m.score === 0 || m.score === 1;
    const scoreStr = isBoolean
      ? m.passed
        ? green("PASS")
        : red("FAIL")
      : m.score >= 0.8
        ? green(m.score.toFixed(2))
        : m.score >= 0.5
          ? yellow(m.score.toFixed(2))
          : red(m.score.toFixed(2));
    const customTag = m.category === "custom" ? dim(" [custom]") : "";
    console.log(
      `    ${dim((m.name ?? "(unknown)").padEnd(32))} ${scoreStr}${customTag}`,
    );
  }
}

type StructuredAgentOutput = {
  answer?: string;
  generatedSql?: string;
  sql?: string;
  query?: string;
  sqlExecutionTimeMs?: number;
  toolCalls?: Array<{
    tool?: string;
    name?: string;
    arguments?: unknown;
    query?: string;
  }>;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    costInCredits?: number;
    model?: string;
  };
};

function buildCustomMetricOutput(
  structuredOutput: StructuredAgentOutput | null,
  rawOutput: string,
): string {
  if (!structuredOutput) return rawOutput;

  const chunks = [
    typeof structuredOutput.answer === "string"
      ? structuredOutput.answer.trim()
      : "",
    typeof structuredOutput.generatedSql === "string"
      ? structuredOutput.generatedSql.trim()
      : "",
  ].filter(Boolean);

  return chunks.length > 0 ? chunks.join("\n\n") : rawOutput;
}

function normalizeActualTools(
  toolCalls: StructuredAgentOutput["toolCalls"] | undefined,
): EvalCaseResult["actualTools"] | undefined {
  if (!toolCalls || toolCalls.length === 0) return undefined;

  const normalized = toolCalls.flatMap((toolCall) => {
    const name =
      typeof toolCall.tool === "string"
        ? toolCall.tool
        : typeof toolCall.name === "string"
          ? toolCall.name
          : "";

    if (!name) return [];

    const argumentsPayload =
      toolCall.arguments !== undefined
        ? toolCall.arguments
        : typeof toolCall.query === "string" && toolCall.query.trim().length > 0
          ? { query: toolCall.query }
          : undefined;

    return [
      argumentsPayload !== undefined
        ? { name, arguments: argumentsPayload }
        : name,
    ];
  });

  return normalized.length > 0 ? normalized : undefined;
}

function normalizeTokenUsage(
  usage: StructuredAgentOutput["usage"] | undefined,
): EvalCaseResult["tokenUsage"] | undefined {
  if (!usage) return undefined;

  const inputTokens =
    typeof usage.inputTokens === "number" && Number.isFinite(usage.inputTokens)
      ? usage.inputTokens
      : 0;
  const outputTokens =
    typeof usage.outputTokens === "number" &&
    Number.isFinite(usage.outputTokens)
      ? usage.outputTokens
      : 0;
  const totalTokens =
    typeof usage.totalTokens === "number" && Number.isFinite(usage.totalTokens)
      ? usage.totalTokens
      : inputTokens + outputTokens;

  const hasAnyTokens = inputTokens > 0 || outputTokens > 0 || totalTokens > 0;
  if (!hasAnyTokens) return undefined;

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(typeof usage.costInCredits === "number" &&
    Number.isFinite(usage.costInCredits)
      ? { costInCredits: usage.costInCredits }
      : {}),
  };
}

function parseStructuredAgentOutput(
  output: string,
): StructuredAgentOutput | null {
  const trimmed = output.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;

    const answer =
      typeof parsed["answer"] === "string"
        ? parsed["answer"]
        : typeof parsed["output"] === "string"
          ? parsed["output"]
          : typeof parsed["text"] === "string"
            ? parsed["text"]
            : undefined;

    const generatedSql =
      typeof parsed["generatedSql"] === "string"
        ? parsed["generatedSql"]
        : typeof parsed["sql"] === "string"
          ? parsed["sql"]
          : typeof parsed["query"] === "string"
            ? parsed["query"]
            : undefined;

    const sqlExecutionTimeMs =
      typeof parsed["sqlExecutionTimeMs"] === "number" &&
      Number.isFinite(parsed["sqlExecutionTimeMs"])
        ? parsed["sqlExecutionTimeMs"]
        : undefined;

    const usageRaw =
      parsed["usage"] && typeof parsed["usage"] === "object"
        ? (parsed["usage"] as Record<string, unknown>)
        : null;

    const usage = usageRaw
      ? {
          ...(typeof usageRaw["inputTokens"] === "number"
            ? { inputTokens: usageRaw["inputTokens"] }
            : {}),
          ...(typeof usageRaw["outputTokens"] === "number"
            ? { outputTokens: usageRaw["outputTokens"] }
            : {}),
          ...(typeof usageRaw["totalTokens"] === "number"
            ? { totalTokens: usageRaw["totalTokens"] }
            : {}),
          ...(typeof usageRaw["costInCredits"] === "number"
            ? { costInCredits: usageRaw["costInCredits"] }
            : {}),
          ...(typeof usageRaw["model"] === "string"
            ? { model: usageRaw["model"] }
            : {}),
        }
      : undefined;

    const toolCallsRaw = Array.isArray(parsed["toolCalls"])
      ? parsed["toolCalls"]
      : null;
    const toolCalls = toolCallsRaw
      ? toolCallsRaw.flatMap((toolCall) => {
          if (!toolCall || typeof toolCall !== "object") return [];
          const item = toolCall as Record<string, unknown>;

          return [
            {
              ...(typeof item["tool"] === "string"
                ? { tool: item["tool"] }
                : {}),
              ...(typeof item["name"] === "string"
                ? { name: item["name"] }
                : {}),
              ...(item["arguments"] !== undefined
                ? { arguments: item["arguments"] }
                : {}),
              ...(typeof item["query"] === "string"
                ? { query: item["query"] }
                : {}),
            },
          ];
        })
      : undefined;

    if (
      !answer &&
      !generatedSql &&
      !usage &&
      typeof sqlExecutionTimeMs !== "number" &&
      (!toolCalls || toolCalls.length === 0)
    ) {
      return null;
    }
    return {
      answer,
      generatedSql,
      sql: generatedSql,
      query: generatedSql,
      ...(typeof sqlExecutionTimeMs === "number" ? { sqlExecutionTimeMs } : {}),
      ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
      ...(usage ? { usage } : {}),
    };
  } catch {
    return null;
  }
}

function buildExperimentBenchmarkMeta(
  suiteName: string,
  benchmarkMeta: EvalSuiteOptions["benchmarkMeta"],
): EvalSuiteOptions["benchmarkMeta"] {
  const experimentId = process.env["EXPERIMENT_ID"]?.trim();
  const experimentRunId = process.env["EXPERIMENT_RUN_ID"]?.trim();
  const variantId = process.env["VARIANT_ID"]?.trim();
  const gitSha = process.env["GIT_SHA"]?.trim();

  if (!experimentId && !experimentRunId && !variantId && !gitSha) {
    return benchmarkMeta;
  }

  return {
    benchmarkId: benchmarkMeta?.benchmarkId ?? suiteName,
    ...(benchmarkMeta ?? {}),
    experimentId,
    experimentRunId,
    variantId,
    gitSha,
  };
}

function printSummary(result: EvalSuiteResult): void {
  const { total, passed, failed, avgScore, tokenUsage, sqlExecution } =
    result.summary;
  const icon = failed === 0 ? green("✓") : red("✗");
  console.log("");
  console.log(
    `  ${icon} ${bold("Summary")}  ${green(String(passed))}/${total} passed · avg score ${avgScore >= 0.8 ? green(avgScore.toFixed(3)) : yellow(avgScore.toFixed(3))}`,
  );
  if (tokenUsage) {
    const tokenCost =
      typeof tokenUsage.costInCredits === "number"
        ? ` · cost=${tokenUsage.costInCredits.toFixed(6)}`
        : "";
    console.log(
      dim(
        `  Tokens → in=${tokenUsage.inputTokens}, out=${tokenUsage.outputTokens}, total=${tokenUsage.totalTokens}${tokenCost}`,
      ),
    );
  }
  if (sqlExecution) {
    console.log(
      dim(
        `  SQL timing → total=${sqlExecution.totalMs.toFixed(2)}ms, avg=${sqlExecution.averageMs.toFixed(2)}ms, cases=${sqlExecution.casesWithSqlTiming}`,
      ),
    );
  }
  console.log(
    dim(`  Results → ${result.runId ? `run ${result.runId}` : "n/a"}`),
  );
  console.log("");
}

function isSqlLikeCase(
  datasetName: string,
  input: string,
  groundTruth: string,
): boolean {
  return (
    datasetName.startsWith("sql-") ||
    datasetName.includes("bird") ||
    /\b(sql|query)\b/i.test(input) ||
    /^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b/i.test(groundTruth)
  );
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
  if (typeof resolver === "function") {
    return (
      resolver as (
        generatedOutput: string,
        input: string,
      ) => T | undefined | Promise<T | undefined>
    )(generatedOutput, input);
  }
  return resolver;
}

// ─── evalSuite ────────────────────────────────────────────────────────────────

/**
 * Run a suite of evaluation cases against your agent, save results to the
 * evals backend, and print a summary table.
 *
 * @example
 * ```ts
 * import { evalSuite } from '@evals/tracing-sdk/eval';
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
    baseUrl = "http://localhost:4097",
    datasetName,
    projectId = process.env["EVAL_PROJECT_ID"],
    datasourceId = process.env["EVAL_DATASOURCE_ID"]?.trim() || undefined,
    caseConcurrency,
    agentVersion = process.env["AGENT_VERSION"] ?? "1.0.0",
    benchmarkMeta,
    metrics = { overall: ["string_similarity"] },
    cases: allCases,
    sourceCommand,
  } = options;

  const maxCaseConcurrency = parseConcurrency(
    caseConcurrency,
    process.env["EVAL_CASE_CONCURRENCY"],
    1,
  );

  // Set by the backend when replaying this exact command to rerun specific
  // cases (see RerunEvaluationCasesUseCase) — scope to just those case ids
  // and target the existing run instead of starting a new one. Absent for
  // every normal invocation, so behavior is unchanged when not rerunning.
  const scopedCaseIds = process.env["EVAL_CASE_IDS"]
    ?.split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  const cases =
    scopedCaseIds && scopedCaseIds.length > 0
      ? allCases.filter((c) => scopedCaseIds.includes(c.id))
      : allCases;
  if (scopedCaseIds && scopedCaseIds.length > 0 && cases.length === 0) {
    throw new Error(
      `[evalSuite] EVAL_CASE_IDS matched none of this suite's cases: ${scopedCaseIds.join(", ")}`,
    );
  }
  const targetRunId = process.env["EVAL_RUN_ID"]?.trim() || undefined;

  const client = new EvalClient(baseUrl);

  printHeader(suiteName, datasetName);

  // 1 — Find or create the dataset
  console.log(dim("  Creating / resolving dataset…"));
  const datasetId = await client.findOrCreateDataset(
    datasetName,
    `Created by evalSuite: ${suiteName}`,
    projectId,
  );

  // 2 — Upload examples (one call; server deduplicates by dataset + input hash if needed)
  console.log(dim("  Uploading examples…"));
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

  // 3 — Start an evaluation run, or target an existing one for a scoped rerun
  const effectiveBenchmarkMeta = buildExperimentBenchmarkMeta(
    suiteName,
    benchmarkMeta,
  );
  const runId = targetRunId
    ? targetRunId
    : effectiveBenchmarkMeta
      ? await client.startBenchmarkRun({
          datasetId,
          agentVersion,
          metrics,
          benchmarkMeta: effectiveBenchmarkMeta,
          ...(sourceCommand ? { sourceCommand } : {}),
        })
      : await client.startRun({
          datasetId,
          agentVersion,
          metrics,
          ...(sourceCommand ? { sourceCommand } : {}),
        });
  console.log(
    dim(
      targetRunId
        ? `  Rerunning ${cases.length} case(s) into existing run ${runId}`
        : `  Run ${runId} started`,
    ),
  );
  console.log("");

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
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - t0,
        };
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
        return { exampleId, generatedOutput: "", customMetrics: [] };
      }

      const customScores: InlineOutput["customMetrics"] = [];
      const structuredOutput = parseStructuredAgentOutput(agentResult.output);
      const customMetricOutput = buildCustomMetricOutput(
        structuredOutput,
        agentResult.output,
      );
      for (const cm of c.customMetrics ?? []) {
        try {
          const raw = await cm.fn(customMetricOutput, groundTruth);
          const scoreValue = typeof raw === "number" ? raw : (raw?.score ?? 0);
          const score = Math.max(0, Math.min(1, scoreValue));
          const detail = typeof raw === "number" ? undefined : raw?.detail;
          customScores.push({
            name: cm.name,
            score,
            passed: score >= 0.8,
            ...(detail ? { detail } : {}),
          });
        } catch {
          customScores.push({
            name: cm.name,
            score: 0,
            passed: false,
            detail: "metric fn threw",
          });
        }
      }

      // Extract SQL from the agent output when the suite is SQL-oriented:
      // either the dataset name signals SQL/benchmark, or the golden output itself is SQL.
      const isSqlCase = isSqlLikeCase(datasetName, c.input, groundTruth);
      const answerForDisplay = structuredOutput?.answer ?? agentResult.output;
      const sqlSource = structuredOutput?.generatedSql ?? agentResult.output;
      const finalOutputForBackend = isSqlCase
        ? extractSqlFromText(sqlSource)
        : answerForDisplay;
      const trace = await resolveEvidence(c.trace, agentResult.output, c.input);
      const session = await resolveEvidence(
        c.session,
        agentResult.output,
        c.input,
      );
      const actualTools = normalizeActualTools(structuredOutput?.toolCalls);
      const tokenUsage = normalizeTokenUsage(structuredOutput?.usage);

      return {
        exampleId,
        generatedOutput: finalOutputForBackend,
        durationMs: agentResult.durationMs,
        metadata: {
          caseId: c.id,
          ...(c.metadata ?? {}),
        },
        ...(tokenUsage ? { tokenUsage } : {}),
        ...(tokenUsage?.costInCredits !== undefined
          ? { costUsd: tokenUsage.costInCredits }
          : {}),
        ...(typeof structuredOutput?.sqlExecutionTimeMs === "number" &&
        Number.isFinite(structuredOutput.sqlExecutionTimeMs)
          ? { sqlExecutionTimeMs: structuredOutput.sqlExecutionTimeMs }
          : {}),
        customMetrics: customScores,
        ...(actualTools ? { actualTools } : {}),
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
        generatedOutput: "",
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
      name:
        (m as unknown as { metric?: string; name?: string }).name ??
        (m as unknown as { metric?: string }).metric ??
        "(unknown)",
      category: m.category,
      score: m.score,
      passed: m.passed,
      ...(m.detail !== undefined ? { detail: m.detail } : {}),
      ...(m.level !== undefined ? { level: m.level } : {}),
      ...(m.component !== undefined ? { component: m.component } : {}),
      ...(m.kind !== undefined ? { kind: m.kind } : {}),
      ...(m.value !== undefined ? { value: m.value } : {}),
      ...(m.unit !== undefined ? { unit: m.unit } : {}),
      ...(m.labels !== undefined ? { labels: m.labels } : {}),
    }));
    const compositeMetric = metrics.find(
      (metric) => metric.name === "bird_final_composite_score",
    );
    const score = compositeMetric?.score ?? serverResult?.score ?? 0;
    const passed = compositeMetric
      ? compositeMetric.score >= 0.8
      : (serverResult?.passed ?? false);
    const serverGeneratedOutput = serverResult?.generatedOutput ?? "";
    const serverGroundTruth = serverResult?.groundTruth ?? groundTruth;

    const isSqlCase = isSqlLikeCase(datasetName, c.input, groundTruth);
    const structuredOutput = parseStructuredAgentOutput(agentResult.output);
    const answerForDisplay = structuredOutput?.answer ?? agentResult.output;
    const sqlSource = structuredOutput?.generatedSql ?? agentResult.output;
    const extractedSql = isSqlCase ? extractSqlFromText(sqlSource) : undefined;
    const generatedOutput = answerForDisplay;
    const tokenUsage = normalizeTokenUsage(structuredOutput?.usage);
    const actualTools =
      serverResult?.actualTools ??
      normalizeActualTools(structuredOutput?.toolCalls);

    const result: EvalCaseResult = {
      id: c.id,
      input: c.input,
      generatedOutput,
      rawOutput: agentResult.output,
      extractedOutput:
        isSqlCase && extractedSql && extractedSql !== generatedOutput
          ? extractedSql
          : isSqlCase &&
              serverGeneratedOutput &&
              serverGeneratedOutput !== generatedOutput
            ? serverGeneratedOutput
            : undefined,
      groundTruth: serverGroundTruth,
      ...(actualTools ? { actualTools } : {}),
      metrics,
      score,
      passed,
      durationMs: agentResult.durationMs,
      ...(tokenUsage ? { tokenUsage } : {}),
      ...(typeof structuredOutput?.sqlExecutionTimeMs === "number" &&
      Number.isFinite(structuredOutput.sqlExecutionTimeMs)
        ? { sqlExecutionTimeMs: structuredOutput.sqlExecutionTimeMs }
        : {}),
    };
    printCaseResult(result);
    return result;
  });

  const tokenUsageTotals = caseResults.reduce(
    (acc, current) => {
      const usage = current.tokenUsage;
      if (!usage) return acc;
      return {
        inputTokens: acc.inputTokens + usage.inputTokens,
        outputTokens: acc.outputTokens + usage.outputTokens,
        totalTokens: acc.totalTokens + usage.totalTokens,
        costInCredits:
          acc.costInCredits +
          (typeof usage.costInCredits === "number" ? usage.costInCredits : 0),
      };
    },
    { inputTokens: 0, outputTokens: 0, totalTokens: 0, costInCredits: 0 },
  );

  const hasTokenUsage =
    tokenUsageTotals.inputTokens > 0 ||
    tokenUsageTotals.outputTokens > 0 ||
    tokenUsageTotals.totalTokens > 0;

  const sqlExecutionTimes = caseResults
    .map((result) => result.sqlExecutionTimeMs)
    .filter(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    );

  const sqlExecutionSummary =
    sqlExecutionTimes.length > 0
      ? {
          totalMs: sqlExecutionTimes.reduce((sum, value) => sum + value, 0),
          averageMs:
            sqlExecutionTimes.reduce((sum, value) => sum + value, 0) /
            sqlExecutionTimes.length,
          casesWithSqlTiming: sqlExecutionTimes.length,
        }
      : undefined;

  const finalResult: EvalSuiteResult = {
    datasetId,
    runId,
    results: caseResults,
    summary: {
      total: caseResults.length,
      passed: caseResults.filter((result) => result.passed).length,
      failed: caseResults.filter((result) => !result.passed).length,
      avgScore:
        caseResults.length > 0
          ? caseResults.reduce((sum, result) => sum + result.score, 0) /
            caseResults.length
          : 0,
      ...(hasTokenUsage
        ? {
            tokenUsage: {
              inputTokens: tokenUsageTotals.inputTokens,
              outputTokens: tokenUsageTotals.outputTokens,
              totalTokens: tokenUsageTotals.totalTokens,
              ...(tokenUsageTotals.costInCredits > 0
                ? { costInCredits: tokenUsageTotals.costInCredits }
                : {}),
            },
          }
        : {}),
      ...(sqlExecutionSummary ? { sqlExecution: sqlExecutionSummary } : {}),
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
