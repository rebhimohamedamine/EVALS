import { readdirSync, existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getDataDir } from "../infrastructure/persistence/json-file-store";
import { extractSqlStructureAuto, type SqlStructure } from "../domain/sql/sql-structure";
import { computeSetF1 } from "../domain/sql/set-f1";
import { PASS_THRESHOLD } from "../domain/evaluation";

// One-off, read-mostly backfill: re-scores every already-stored SQL case with the
// four parser-derived F1 metrics (table/column/join/predicate) plus the existing
// execution_accuracy score already on file. Never rewrites summary.json or
// cases/*.json — writes a new fine-grained-metrics.json alongside them per run,
// so nothing about the original recorded run is touched (see the fine-grained
// SQL metrics plan, "Former vs. newer test cases").

type StoredCaseFile = {
  caseId: string;
  golden: { sql?: unknown };
  prediction: { sql?: unknown };
  metrics: Array<{ metric: string; score: number }>;
  score: number;
  passed: boolean;
};

type FineGrainedFields = Exclude<keyof SqlStructure, never>;

const F1_FIELDS: Array<{ metric: string; field: FineGrainedFields }> = [
  { metric: "table_retrieval_f1", field: "tables" },
  { metric: "column_mapping_f1", field: "columns" },
  { metric: "join_key_f1", field: "joinKeys" },
  { metric: "domain_knowledge_f1", field: "predicates" },
];

type CaseReport = {
  caseId: string;
  oldScore: number;
  oldPassed: boolean;
  newScore: number;
  newPassed: boolean;
  metrics: Record<string, number>;
};

type SkipReason = "missingSql" | "parseError";

function runsRoot(): string {
  return join(getDataDir(), "evaluations", "runs");
}

function listCaseFiles(runId: string): string[] {
  const casesDir = join(runsRoot(), runId, "cases");
  if (!existsSync(casesDir)) return [];
  return readdirSync(casesDir)
    .filter((name) => name.endsWith(".json") && !name.includes(".bak."))
    .map((name) => join(casesDir, name));
}

function listRunIds(): string[] {
  const root = runsRoot();
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

async function scoreCase(
  path: string,
): Promise<{ report: CaseReport } | { skipped: SkipReason; caseId: string }> {
  const stored = await readJson<StoredCaseFile>(path);
  const goldenSql = asNonEmptyString(stored.golden?.sql);
  const predictedSql = asNonEmptyString(stored.prediction?.sql);
  if (!goldenSql || !predictedSql) {
    return { skipped: "missingSql", caseId: stored.caseId };
  }

  let golden: SqlStructure;
  let predicted: SqlStructure;
  try {
    golden = extractSqlStructureAuto(goldenSql);
    predicted = extractSqlStructureAuto(predictedSql);
  } catch {
    return { skipped: "parseError", caseId: stored.caseId };
  }

  const executionAccuracy =
    stored.metrics.find((metric) => metric.metric === "execution_accuracy")?.score ?? 0;

  const metrics: Record<string, number> = { execution_accuracy: executionAccuracy };
  for (const { metric, field } of F1_FIELDS) {
    metrics[metric] = computeSetF1(predicted[field], golden[field]).f1;
  }

  const newScore =
    Object.values(metrics).reduce((sum, value) => sum + value, 0) / Object.keys(metrics).length;

  return {
    report: {
      caseId: stored.caseId,
      oldScore: stored.score,
      oldPassed: stored.passed,
      newScore,
      newPassed: newScore >= PASS_THRESHOLD,
      metrics,
    },
  };
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

async function backfillRun(runId: string) {
  const casePaths = listCaseFiles(runId);
  if (casePaths.length === 0) {
    console.log(`[backfill-fine-grained-sql-metrics] ${runId}: no cases/ directory, skipping run.`);
    return null;
  }

  const reports: CaseReport[] = [];
  const skipped: Record<SkipReason, string[]> = { missingSql: [], parseError: [] };

  for (const path of casePaths) {
    const outcome = await scoreCase(path);
    if ("skipped" in outcome) {
      skipped[outcome.skipped].push(outcome.caseId);
      continue;
    }
    reports.push(outcome.report);
  }

  if (reports.length === 0) {
    console.log(
      `[backfill-fine-grained-sql-metrics] ${runId}: 0/${casePaths.length} cases had both golden+predicted SQL, skipping run.`,
    );
    return null;
  }

  const failToPass = reports.filter((r) => !r.oldPassed && r.newPassed).map((r) => r.caseId);
  const passToFail = reports.filter((r) => r.oldPassed && !r.newPassed).map((r) => r.caseId);

  const perMetricAverage: Record<string, number> = {};
  for (const key of ["execution_accuracy", ...F1_FIELDS.map((f) => f.metric)]) {
    perMetricAverage[key] = average(reports.map((r) => r.metrics[key] ?? 0));
  }

  const summary = {
    runId,
    generatedAt: new Date().toISOString(),
    totalCases: casePaths.length,
    scoredCases: reports.length,
    skipped: {
      missingSql: skipped.missingSql.length,
      parseError: skipped.parseError.length,
      parseErrorCaseIds: skipped.parseError,
    },
    oldPack: {
      averageScore: average(reports.map((r) => r.oldScore)),
      passRate: average(reports.map((r) => (r.oldPassed ? 1 : 0))),
    },
    newPack: {
      averageScore: average(reports.map((r) => r.newScore)),
      passRate: average(reports.map((r) => (r.newPassed ? 1 : 0))),
      perMetricAverage,
    },
    flips: {
      failToPass: { count: failToPass.length, caseIds: failToPass },
      passToFail: { count: passToFail.length, caseIds: passToFail },
    },
    cases: reports,
  };

  const outPath = join(runsRoot(), runId, "fine-grained-metrics.json");
  await writeFile(outPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  console.log(
    `[backfill-fine-grained-sql-metrics] ${runId}: scored ${reports.length}/${casePaths.length} ` +
      `(skipped ${skipped.missingSql.length} missing SQL, ${skipped.parseError.length} parse errors). ` +
      `old avg ${summary.oldPack.averageScore.toFixed(4)} (pass ${(summary.oldPack.passRate * 100).toFixed(1)}%) -> ` +
      `new avg ${summary.newPack.averageScore.toFixed(4)} (pass ${(summary.newPack.passRate * 100).toFixed(1)}%). ` +
      `Wrote ${outPath}`,
  );

  return summary;
}

async function main() {
  const runId = process.argv[2];
  const runIds = runId ? [runId] : listRunIds();
  console.log(
    `[backfill-fine-grained-sql-metrics] Scanning ${runIds.length} run(s)${runId ? "" : " under " + runsRoot()}.`,
  );

  for (const id of runIds) {
    await backfillRun(id);
  }
}

main().catch((error) => {
  console.error("[backfill-fine-grained-sql-metrics] Failed:", error);
  process.exit(1);
});
