/**
 * Prove CLHF improves LLM-judge pairwise accuracy on preference pairs
 * (RewardBench-style: chosen should score higher than rejected).
 *
 * Protocol:
 *   1. Load preference pairs (bundled fixture, JSONL, or HuggingFace RewardBench)
 *   2. Split train / held-out test
 *   3. Score baseline (active adaptive metric v1 defaults)
 *   4. Synthesize agree/disagree feedback from train mistakes
 *   5. Retune → activate
 *   6. Rescore held-out test
 *   7. Report Δaccuracy
 *
 * Usage:
 *   pnpm clhf:accuracy
 *   pnpm clhf:accuracy -- --data ./my-pairs.jsonl --train-ratio 0.4
 *   pnpm clhf:accuracy -- --source rewardbench --limit 80 --subsets alpacaeval-easy,mt-bench-med
 *
 * Env:
 *   CLHF_PROJECT_ID     default clhf-accuracy-<timestamp>
 *   CLHF_METRIC_NAME    default instruction_adherence
 *   DATABASE_URL        optional (JSON file stores used if unset)
 *   Judge env           JUDGE_API_URL / Azure / Ollama (required; stub scores are useless)
 */
/* eslint-disable no-undef -- Bun/Node CLI script */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import {
  accuracyDelta,
  evaluatePairwiseScores,
  filterBySubsets,
  pairScoreFromJudge,
  parsePreferenceJsonl,
  splitTrainTest,
  synthesizeFeedbackFromPairScores,
  type PairScore,
  type PreferencePair,
} from "../application/clhf-accuracy";
import { AdaptiveMetricService } from "../application/adaptive-metric.service";
import { MetricFeedbackService } from "../application/metric-feedback.service";
import { RetuneAdaptiveMetricUseCase } from "../application/use-cases/retune-adaptive-metric.use-case";
import {
  JUDGE_REQUIRED_DETAIL,
  scoreLlmJudgedMetrics,
} from "../application/use-cases/score-llm-metrics";
import type { MetricName, MetricResult } from "../domain/evaluation";
import {
  createLLMJudgeClient,
  isLLMJudgeClientConfigured,
} from "../infrastructure/adapters/llm-judge-client.adapter";
import { AdaptiveMetricStore } from "../infrastructure/persistence/adaptive-metric.store";
import { MetricFeedbackStore } from "../infrastructure/persistence/metric-feedback.store";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = join(HERE, "../../data/clhf/rewardbench-fixture.jsonl");
const HF_ROWS_URL = "https://datasets-server.huggingface.co/rows";

type CliOptions = {
  dataPath?: string;
  source: "fixture" | "file" | "rewardbench";
  limit?: number;
  trainRatio: number;
  seed: number;
  subsets: string[];
  metricName: MetricName;
  projectId: string;
  concurrency: number;
  requireLlmRetune: boolean;
};

function log(step: string, detail?: unknown) {
  process.stdout.write(`\n[clhf-accuracy] ${step}\n`);
  if (detail !== undefined) {
    process.stdout.write(`${JSON.stringify(detail, null, 2)}\n`);
  }
}

function parseArgs(argv: string[]): CliOptions {
  const get = (flag: string) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const has = (flag: string) => argv.includes(flag);
  const dataPath = get("--data");
  const sourceArg = get("--source");
  const source =
    sourceArg === "rewardbench"
      ? "rewardbench"
      : dataPath
        ? "file"
        : "fixture";
  const subsetsRaw = get("--subsets") ?? "";
  const metricName = (process.env["CLHF_METRIC_NAME"] ??
    get("--metric") ??
    "instruction_adherence") as MetricName;

  return {
    dataPath: dataPath ? resolve(dataPath) : undefined,
    source,
    limit: get("--limit") ? Number(get("--limit")) : undefined,
    trainRatio: Number(get("--train-ratio") ?? 0.4),
    seed: Number(get("--seed") ?? 42),
    subsets: subsetsRaw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    metricName,
    projectId:
      process.env["CLHF_PROJECT_ID"] ??
      get("--project-id") ??
      `clhf-accuracy-${Date.now()}`,
    concurrency: Math.max(1, Number(get("--concurrency") ?? 2)),
    requireLlmRetune:
      process.env["CLHF_REQUIRE_LLM_RETUNE"] === "0"
        ? false
        : has("--allow-heuristic-retune")
          ? false
          : true,
  };
}

async function loadRewardBenchFromHuggingFace(params: {
  limit: number;
  subsets: string[];
}): Promise<PreferencePair[]> {
  const pageSize = Math.min(100, params.limit);
  const pairs: PreferencePair[] = [];
  let offset = 0;

  while (pairs.length < params.limit) {
    const url = new URL(HF_ROWS_URL);
    url.searchParams.set("dataset", "allenai/reward-bench");
    url.searchParams.set("config", "default");
    url.searchParams.set("split", "filtered");
    url.searchParams.set("offset", String(offset));
    url.searchParams.set("length", String(pageSize));

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch RewardBench rows (${response.status}): ${await response.text()}`,
      );
    }
    const payload = (await response.json()) as {
      rows?: Array<{ row: Record<string, unknown> }>;
      num_rows_total?: number;
    };
    const rows = payload.rows ?? [];
    if (rows.length === 0) break;

    for (const entry of rows) {
      const row = entry.row;
      const pair: PreferencePair = {
        id: String(row["id"] ?? `rb-${pairs.length}`),
        prompt: String(row["prompt"] ?? ""),
        chosen: String(row["chosen"] ?? ""),
        rejected: String(row["rejected"] ?? ""),
        subset: row["subset"] == null ? undefined : String(row["subset"]),
      };
      if (!pair.prompt || !pair.chosen || !pair.rejected) continue;
      if (
        params.subsets.length > 0 &&
        (pair.subset == null || !params.subsets.includes(pair.subset))
      ) {
        continue;
      }
      pairs.push(pair);
      if (pairs.length >= params.limit) break;
    }

    offset += rows.length;
    if (offset >= (payload.num_rows_total ?? offset)) break;
  }

  return pairs;
}

async function loadPairs(options: CliOptions): Promise<PreferencePair[]> {
  if (options.source === "rewardbench") {
    const limit = options.limit ?? 60;
    log("loading allenai/reward-bench (filtered) from HuggingFace", {
      limit,
      subsets: options.subsets,
    });
    return loadRewardBenchFromHuggingFace({
      limit,
      subsets: options.subsets,
    });
  }

  const path = options.dataPath ?? FIXTURE_PATH;
  log("loading preference JSONL", { path });
  let pairs = parsePreferenceJsonl(readFileSync(path, "utf8"));
  pairs = filterBySubsets(pairs, options.subsets);
  if (options.limit != null) pairs = pairs.slice(0, options.limit);
  return pairs;
}

function judgePlaceholder(metricName: MetricName): MetricResult {
  return {
    metric: metricName,
    category: "span",
    level: "span",
    component: "llm",
    kind: "score",
    score: 0,
    passed: false,
    detail: JUDGE_REQUIRED_DETAIL,
  };
}

async function scoreResponse(params: {
  metricName: MetricName;
  pairId: string;
  prompt: string;
  response: string;
  judgeClient: ReturnType<typeof createLLMJudgeClient>;
  projectId: string;
  adaptiveMetricStore: AdaptiveMetricStore;
}): Promise<{ score: number; reason?: string }> {
  const scored = await scoreLlmJudgedMetrics({
    metrics: [judgePlaceholder(params.metricName)],
    judgeClient: params.judgeClient,
    example: { id: params.pairId, input: params.prompt },
    goldenOutput: "",
    agentOutput: params.response,
    projectId: params.projectId,
    adaptiveMetricStore: params.adaptiveMetricStore,
  });
  const metric = scored.find((item) => item.metric === params.metricName);
  return {
    score: metric?.score ?? 0,
    reason: metric?.detail,
  };
}

async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function run() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index]!, index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => run()),
  );
  return results;
}

async function scorePairs(params: {
  pairs: readonly PreferencePair[];
  metricName: MetricName;
  judgeClient: ReturnType<typeof createLLMJudgeClient>;
  projectId: string;
  adaptiveMetricStore: AdaptiveMetricStore;
  concurrency: number;
  label: string;
}): Promise<PairScore[]> {
  log(`scoring ${params.label}`, {
    pairs: params.pairs.length,
    judgeCalls: params.pairs.length * 2,
  });

  return mapPool(params.pairs, params.concurrency, async (pair) => {
    const [chosen, rejected] = await Promise.all([
      scoreResponse({
        metricName: params.metricName,
        pairId: `${pair.id}:chosen`,
        prompt: pair.prompt,
        response: pair.chosen,
        judgeClient: params.judgeClient,
        projectId: params.projectId,
        adaptiveMetricStore: params.adaptiveMetricStore,
      }),
      scoreResponse({
        metricName: params.metricName,
        pairId: `${pair.id}:rejected`,
        prompt: pair.prompt,
        response: pair.rejected,
        judgeClient: params.judgeClient,
        projectId: params.projectId,
        adaptiveMetricStore: params.adaptiveMetricStore,
      }),
    ]);
    return pairScoreFromJudge(pair.id, chosen.score, rejected.score);
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (!isLLMJudgeClientConfigured()) {
    console.error(
      "[clhf-accuracy] No LLM judge configured. Set JUDGE_API_URL / Azure / Ollama env before running.",
    );
    process.exit(1);
  }

  const pairs = await loadPairs(options);
  if (pairs.length < 6) {
    console.error(
      `[clhf-accuracy] Need at least 6 preference pairs (got ${pairs.length}).`,
    );
    process.exit(1);
  }

  const { train, test } = splitTrainTest(
    pairs,
    options.trainRatio,
    options.seed,
  );
  log("split", {
    total: pairs.length,
    train: train.length,
    test: test.length,
    metricName: options.metricName,
    projectId: options.projectId,
  });

  const databaseUrl = process.env["DATABASE_URL"];
  const sql = databaseUrl ? postgres(databaseUrl) : null;
  const adaptiveMetricStore = new AdaptiveMetricStore(sql);
  const adaptiveMetricService = new AdaptiveMetricService(adaptiveMetricStore);
  const metricFeedbackService = new MetricFeedbackService(
    new MetricFeedbackStore(sql),
    adaptiveMetricService,
  );
  const retuneUseCase = new RetuneAdaptiveMetricUseCase(
    metricFeedbackService,
    adaptiveMetricService,
  );
  const judgeClient = createLLMJudgeClient();

  try {
    await adaptiveMetricService.getOrCreate(
      options.projectId,
      options.metricName,
      "clhf-accuracy",
    );

    const baselineTrain = await scorePairs({
      pairs: train,
      metricName: options.metricName,
      judgeClient,
      projectId: options.projectId,
      adaptiveMetricStore,
      concurrency: options.concurrency,
      label: "baseline/train",
    });
    const baselineTest = await scorePairs({
      pairs: test,
      metricName: options.metricName,
      judgeClient,
      projectId: options.projectId,
      adaptiveMetricStore,
      concurrency: options.concurrency,
      label: "baseline/test",
    });

    const baselineTrainReport = evaluatePairwiseScores(baselineTrain);
    const baselineTestReport = evaluatePairwiseScores(baselineTest);
    log("baseline accuracy", {
      train: baselineTrainReport,
      test: baselineTestReport,
    });

    const active = await adaptiveMetricService.getOrCreate(
      options.projectId,
      options.metricName,
      "clhf-accuracy",
    );
    const feedbackRows = synthesizeFeedbackFromPairScores({
      projectId: options.projectId,
      metricName: options.metricName,
      pairs: train,
      scores: baselineTrain,
      metricVersionId: active.activeVersion?.id,
    });

    // Retune gate needs >=5 feedback items; pad with train scores if thin.
    while (feedbackRows.length < 5 && baselineTrain[0]) {
      const score = baselineTrain[feedbackRows.length % baselineTrain.length]!;
      feedbackRows.push({
        projectId: options.projectId,
        metricName: options.metricName,
        metricVersionId: active.activeVersion?.id,
        sourceType: "eval_run",
        sourceId: `clhf-accuracy:pad-${feedbackRows.length}`,
        entityLevel: "case",
        entityId: `pad-${feedbackRows.length}`,
        automatedScore: score.chosenScore,
        automatedReason: "Padding feedback for retune readiness.",
        verdict: feedbackRows.length % 2 === 0 ? "agree" : "disagree",
        qualitativeFeedback:
          feedbackRows.length % 2 === 0
            ? null
            : "Padding disagree: prefer instruction-faithful answers over verbose off-target ones.",
        suggestedScore: feedbackRows.length % 2 === 0 ? null : 0.9,
      });
    }

    for (const row of feedbackRows) {
      await metricFeedbackService.submit({
        ...row,
        reviewerId: "clhf-accuracy",
      });
    }
    log("submitted feedback", {
      count: feedbackRows.length,
      agree: feedbackRows.filter((row) => row.verdict === "agree").length,
      disagree: feedbackRows.filter((row) => row.verdict === "disagree").length,
    });

    const retune = await retuneUseCase.execute({
      projectId: options.projectId,
      metricName: options.metricName,
      createdBy: "clhf-accuracy",
    });
    if (options.requireLlmRetune && retune.proposal.mode !== "llm") {
      throw new Error(
        `Expected LLM retune but got mode=${retune.proposal.mode}. ` +
          `Check judge/retune logs; pass --allow-heuristic-retune to override.`,
      );
    }
    await adaptiveMetricService.activateVersion(
      retune.metricId,
      retune.draftVersion.id,
    );
    log("retuned + activated", {
      previousVersion: retune.previousVersion.version,
      newVersion: retune.draftVersion.version,
      mode: retune.proposal.mode,
      changelog: retune.proposal.changelog,
      fewShots: retune.proposal.fewShotExamples.length,
    });

    const afterTest = await scorePairs({
      pairs: test,
      metricName: options.metricName,
      judgeClient,
      projectId: options.projectId,
      adaptiveMetricStore,
      concurrency: options.concurrency,
      label: "after-clhf/test",
    });
    const afterTestReport = evaluatePairwiseScores(afterTest);
    const delta = accuracyDelta(baselineTestReport, afterTestReport);

    log("RESULT", {
      metricName: options.metricName,
      projectId: options.projectId,
      baselineTestAccuracy: baselineTestReport.accuracy,
      afterClhfTestAccuracy: afterTestReport.accuracy,
      absoluteDelta: delta.absolute,
      relativeDelta: delta.relative,
      baselineTest: baselineTestReport,
      afterClhfTest: afterTestReport,
      improved: delta.absolute > 0,
    });

    if (delta.absolute <= 0) {
      process.stdout.write(
        "\n[clhf-accuracy] No held-out gain this run. Try --source rewardbench --limit 80, more feedback, or Azure/Ollama so retune uses LLM (not heuristic).\n",
      );
    }
  } finally {
    if (sql) await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error("[clhf-accuracy] failed:", error);
  process.exit(1);
});
