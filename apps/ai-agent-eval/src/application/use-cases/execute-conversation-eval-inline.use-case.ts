import {
  computeConversationMetrics,
  newConversationEvalResultId,
} from "../../domain/conversation-eval";
import type {
  ConversationEvalResult,
  ConversationEvalRunId,
  ConversationMessage,
  ConversationMetricResult,
  ConversationTurnResult,
} from "../../domain/conversation-eval";
import {
  computeAllMetrics,
  PASS_THRESHOLD,
} from "../../domain/evaluation";
import type {
  MetricCategory,
  MetricName,
  MetricResult,
} from "../../domain/evaluation";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import type { ConversationEvalRepository } from "../../domain/ports/conversation-eval-repository.port";
import { ConversationEvalRunNotFoundError } from "../evaluation-errors";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ConversationInlineTurnOutput = {
  agentResponse: string;
  durationMs?: number;
  customMetrics?: {
    name: string;
    score: number;
    passed: boolean;
    detail?: string;
  }[];
};

export type ConversationInlineOutput = {
  exampleId: string;
  turns: ConversationInlineTurnOutput[];
};

export type ExecuteConversationEvalInlineCommand = {
  runId: ConversationEvalRunId;
  outputs: ConversationInlineOutput[];
};

export type ConversationInlineCaseResult = {
  exampleId: string;
  turns: ConversationTurnResult[];
  conversationMetrics: ConversationMetricResult[];
  overallScore: number;
  passed: boolean;
  error?: string;
};

export type ExecuteConversationEvalInlineResult = {
  runId: ConversationEvalRunId;
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: ConversationInlineCaseResult[];
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function avg(nums: number[]): number {
  if (nums.length === 0) return 0;
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

function turnDurationMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class ExecuteConversationEvalInlineUseCase {
  constructor(
    private readonly datasetRepo: ConversationDatasetRepository,
    private readonly evalRepo: ConversationEvalRepository,
  ) {}

  async execute(
    command: ExecuteConversationEvalInlineCommand,
  ): Promise<ExecuteConversationEvalInlineResult> {
    const { runId, outputs } = command;

    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new ConversationEvalRunNotFoundError(runId);

    const examples = await this.datasetRepo.listExamples(run.datasetId);
    const exampleMap = new Map(
      examples.map((e) => [e.id as string, e] as const),
    );

    await this.evalRepo.updateRunStatus(runId, "running", {
      startedAt: new Date(),
    });

    let passedCount = 0;
    let totalScore = 0;
    const resultRows: ConversationInlineCaseResult[] = [];

    for (const output of outputs) {
      const example = exampleMap.get(output.exampleId);

      if (!example) {
        resultRows.push({
          exampleId: output.exampleId,
          turns: [],
          conversationMetrics: [],
          overallScore: 0,
          passed: false,
          error: `Conversation example not found: ${output.exampleId}`,
        });
        continue;
      }

      const maxTurns = Math.max(example.turns.length, output.turns.length);
      const turnResults: ConversationTurnResult[] = [];
      const transcript: ConversationMessage[] = [];

      for (let i = 0; i < maxTurns; i++) {
        const expected = example.turns[i];
        const actual = output.turns[i];

        const userMessage = expected?.userMessage ?? "";
        const goldenResponse = expected?.goldenResponse ?? null;
        const agentResponse = actual?.agentResponse ?? "";

        const builtInMetrics: MetricResult[] =
          goldenResponse !== null
            ? computeAllMetrics({
                goldenOutput: goldenResponse,
                agentOutput: agentResponse,
                config: run.perTurnMetrics,
              })
            : [];

        const customMetrics: MetricResult[] = (actual?.customMetrics ?? []).map(
          (cm) => ({
            metric: cm.name as MetricName,
            category: "custom" as MetricCategory,
            score: clamp01(cm.score),
            passed: cm.passed,
            ...(cm.detail ? { detail: cm.detail } : {}),
          }),
        );

        const allTurnMetrics = [...builtInMetrics, ...customMetrics];
        const turnScore =
          allTurnMetrics.length > 0
            ? avg(allTurnMetrics.map((m) => m.score))
            : 0;

        const turnResult: ConversationTurnResult = {
          turnIndex: i,
          userMessage,
          agentResponse,
          goldenResponse,
          turnMetrics: allTurnMetrics,
          turnScore,
          durationMs: turnDurationMs(actual?.durationMs),
          ...(actual ? {} : { error: `Missing agent output for turn ${i}` }),
        };
        turnResults.push(turnResult);

        transcript.push({ role: "user", content: userMessage });
        transcript.push({ role: "assistant", content: agentResponse });
      }

      const conversationMetrics = computeConversationMetrics({
        transcript,
        turns: example.turns,
        metrics: run.conversationMetrics,
      });

      const overallScore = avg([
        ...turnResults.map((t) => t.turnScore),
        ...conversationMetrics.map((m) => m.score),
      ]);
      const passed = overallScore >= PASS_THRESHOLD;

      totalScore += overallScore;
      if (passed) passedCount++;

      const evalResult: ConversationEvalResult = {
        id: newConversationEvalResultId(),
        runId,
        exampleId: example.id,
        turns: turnResults,
        conversationMetrics,
        overallScore,
        passed,
        createdAt: new Date(),
      };
      await this.evalRepo.saveResult(evalResult);

      resultRows.push({
        exampleId: output.exampleId,
        turns: turnResults,
        conversationMetrics,
        overallScore,
        passed,
      });
    }

    await this.evalRepo.updateRunStatus(runId, "completed", {
      completedAt: new Date(),
    });

    const avgScore =
      outputs.length > 0
        ? Math.round((totalScore / outputs.length) * 1000) / 1000
        : 0;

    return {
      runId,
      total: outputs.length,
      passed: passedCount,
      failed: outputs.length - passedCount,
      avgScore,
      results: resultRows,
    };
  }
}
