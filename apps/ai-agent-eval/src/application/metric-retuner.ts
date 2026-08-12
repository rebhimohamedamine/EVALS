import type {
  AdaptiveMetricFewShotExample,
  AdaptiveMetricVersion,
} from "../domain/adaptive-metric";
import type { MetricFeedback } from "../domain/metric-feedback";
import {
  llmMetricRetuneResponseSchema,
  type MetricRetuneProposal,
} from "../domain/metric-retune";
import {
  completeJudgeJsonPrompt,
  extractJsonObjectText,
} from "../infrastructure/adapters/judge-json-completion.adapter";
import { getLogger } from "../lib/logger";

const RETUNE_SYSTEM_PROMPT = `You improve LLM-as-judge evaluation criteria for AI agent metrics.
Given the current criteria and human reviewer feedback on automated scores, produce revised criteria and few-shot examples.
Respond with a single minified JSON object only (no markdown, no commentary) using this schema:
{
  "criteria_prompt": "string — full updated scoring criteria (keep under 1200 chars)",
  "few_shot_examples": [
    {
      "input": "string — scenario or excerpt being judged",
      "output": "string — expected judge label or summary",
      "score": 0.0-1.0,
      "reason": "string — why this score applies",
      "verdict": "agree" | "disagree" (optional)
    }
  ],
  "system_prompt": "string (optional — keep unchanged unless feedback requires it)",
  "changelog": "string — concise summary of what changed and why"
}
Rules:
- Include at most 5 few_shot_examples
- Prefer short strings; do not wrap the JSON in code fences
- Ensure the JSON is complete and valid`;

const RETUNE_SYSTEM_PROMPT_G_EVAL = `You improve LLM-as-judge evaluation steps for AI agent metrics.
Given the current evaluation steps and human reviewer feedback on automated scores, produce a revised list of evaluation steps and few-shot examples.
Respond with a single minified JSON object only (no markdown, no commentary) using this schema:
{
  "evaluation_steps": ["string — one evaluation step", ...],
  "few_shot_examples": [
    {
      "input": "string — scenario or excerpt being judged",
      "output": "string — expected judge label or summary",
      "score": 0.0-1.0,
      "reason": "string — why this score applies",
      "verdict": "agree" | "disagree" (optional)
    }
  ],
  "system_prompt": "string (optional — keep unchanged unless feedback requires it)",
  "changelog": "string — concise summary of what changed and why"
}
Rules:
- Include at most 5 few_shot_examples and at most 8 evaluation_steps
- Prefer short strings; do not wrap the JSON in code fences
- Ensure the JSON is complete and valid`;

type RetuneParams = {
  metricName: string;
  activeVersion: AdaptiveMetricVersion;
  feedback: MetricFeedback[];
};

export class MetricRetuner {
  async propose(params: RetuneParams): Promise<MetricRetuneProposal> {
    const llmProposal = await this.proposeWithLlm(params);
    if (llmProposal) return llmProposal;
    return this.proposeHeuristic(params);
  }

  private async proposeWithLlm(
    params: RetuneParams,
  ): Promise<MetricRetuneProposal | null> {
    const logger = await getLogger();
    const isGEval = params.activeVersion.evaluationMethod === "g_eval";
    const system = isGEval ? RETUNE_SYSTEM_PROMPT_G_EVAL : RETUNE_SYSTEM_PROMPT;
    const userPrompt = buildRetuneUserPrompt(params);

    const attempts = [
      userPrompt,
      [
        userPrompt,
        "",
        "IMPORTANT: Your previous answer was invalid or truncated.",
        "Return ONLY one complete minified JSON object matching the schema.",
        "Max 3 few_shot_examples. No markdown fences.",
      ].join("\n"),
    ];

    for (const [index, user] of attempts.entries()) {
      const raw = await completeJudgeJsonPrompt({ system, user });
      if (!raw) {
        logger.warn(
          { metricName: params.metricName, attempt: index + 1 },
          "[metric-retuner] LLM retune returned no content",
        );
        continue;
      }

      try {
        const jsonText = extractJsonObjectText(raw) ?? raw;
        const parsed = llmMetricRetuneResponseSchema.parse(JSON.parse(jsonText));
        const systemPrompt =
          parsed.system_prompt?.trim() || params.activeVersion.systemPrompt;

        if (isGEval) {
          if (!parsed.evaluation_steps || parsed.evaluation_steps.length === 0) {
            logger.warn(
              { metricName: params.metricName, attempt: index + 1 },
              "[metric-retuner] LLM retune missing evaluation_steps",
            );
            continue;
          }
          return {
            criteriaPrompt: params.activeVersion.criteriaPrompt,
            evaluationSteps: parsed.evaluation_steps,
            fewShotExamples: parsed.few_shot_examples.slice(0, 12),
            systemPrompt,
            changelog: parsed.changelog.trim(),
            mode: "llm",
          };
        }

        if (!parsed.criteria_prompt) {
          logger.warn(
            { metricName: params.metricName, attempt: index + 1 },
            "[metric-retuner] LLM retune missing criteria_prompt",
          );
          continue;
        }
        return {
          criteriaPrompt: parsed.criteria_prompt.trim(),
          fewShotExamples: parsed.few_shot_examples.slice(0, 12),
          systemPrompt,
          changelog: parsed.changelog.trim(),
          mode: "llm",
        };
      } catch (error) {
        logger.warn(
          {
            metricName: params.metricName,
            attempt: index + 1,
            err: error,
            rawLength: raw.length,
            rawHead: raw.slice(0, 180),
            rawTail: raw.slice(-180),
          },
          "[metric-retuner] Failed to parse LLM retune JSON",
        );
      }
    }

    logger.warn(
      { metricName: params.metricName },
      "[metric-retuner] LLM retune exhausted retries; falling back to heuristic",
    );
    return null;
  }

  private proposeHeuristic(params: RetuneParams): MetricRetuneProposal {
    const disagreeItems = params.feedback.filter((row) => row.verdict === "disagree");
    const correctionLines = disagreeItems
      .map((row) => row.qualitativeFeedback?.trim())
      .filter((value): value is string => Boolean(value));

    const fewShotExamples = buildFewShotExamples(params.feedback);
    const changelog = `Heuristic retune from ${params.feedback.length} feedback items (${disagreeItems.length} corrections incorporated). Review and activate the draft before scoring production traffic.`;

    if (params.activeVersion.evaluationMethod === "g_eval") {
      const evaluationSteps = [
        ...(params.activeVersion.evaluationSteps ?? []),
        ...correctionLines.map((line) => `Reviewer correction: ${line}`),
      ];
      return {
        criteriaPrompt: params.activeVersion.criteriaPrompt,
        evaluationSteps,
        fewShotExamples,
        systemPrompt: params.activeVersion.systemPrompt,
        changelog,
        mode: "heuristic",
      };
    }

    const correctionsBlock =
      correctionLines.length > 0
        ? `\n\n## Human reviewer corrections\n${correctionLines.map((line) => `- ${line}`).join("\n")}`
        : "";
    const criteriaPrompt = `${params.activeVersion.criteriaPrompt.trim()}${correctionsBlock}`.trim();

    return {
      criteriaPrompt,
      fewShotExamples,
      systemPrompt: params.activeVersion.systemPrompt,
      changelog,
      mode: "heuristic",
    };
  }
}

function buildRetuneUserPrompt(params: RetuneParams): string {
  const prioritized = [...params.feedback].sort((left, right) => {
    if (left.verdict === right.verdict) return 0;
    return left.verdict === "disagree" ? -1 : 1;
  });
  const feedbackLines = prioritized
    .slice(0, 20)
    .map((row, index) => {
      const parts = [
        `${index + 1}. verdict=${row.verdict}`,
        row.automatedScore !== null && row.automatedScore !== undefined
          ? `automated_score=${row.automatedScore}`
          : null,
        row.automatedReason
          ? `automated_reason=${JSON.stringify(row.automatedReason.slice(0, 180))}`
          : null,
        row.qualitativeFeedback
          ? `reviewer_note=${JSON.stringify(row.qualitativeFeedback.slice(0, 220))}`
          : null,
        row.suggestedScore !== null && row.suggestedScore !== undefined
          ? `suggested_score=${row.suggestedScore}`
          : null,
      ].filter(Boolean);
      return parts.join(" | ");
    })
    .join("\n");

  const currentContentBlock =
    params.activeVersion.evaluationMethod === "g_eval"
      ? [
          "Current evaluation steps:",
          JSON.stringify(params.activeVersion.evaluationSteps ?? [], null, 2),
        ]
      : ["Current criteria prompt:", params.activeVersion.criteriaPrompt];

  return [
    `Metric name: ${params.metricName}`,
    "",
    "Current system prompt:",
    params.activeVersion.systemPrompt,
    "",
    ...currentContentBlock,
    "",
    "Existing few-shot examples:",
    JSON.stringify(params.activeVersion.fewShotExamples.slice(0, 3), null, 2),
    "",
    "Human feedback (disagree items first):",
    feedbackLines || "(none)",
    "",
    "Revise so future automated scores align with reviewer judgments.",
    "Preserve metric intent; incorporate disagree feedback as explicit scoring guidance.",
    "Return one complete minified JSON object only.",
  ].join("\n");
}

function buildFewShotExamples(feedback: MetricFeedback[]): AdaptiveMetricFewShotExample[] {
  return feedback.slice(0, 8).map((row) => ({
    input:
      row.automatedReason?.trim() ||
      `${row.entityLevel} ${row.entityId} (${row.sourceType})`,
    output:
      row.suggestedScore !== null && row.suggestedScore !== undefined
        ? `score=${row.suggestedScore}`
        : row.automatedLabel?.trim() || `score=${row.automatedScore ?? "unknown"}`,
    score:
      row.suggestedScore ??
      row.automatedScore ??
      (row.verdict === "agree" ? 1 : 0),
    reason:
      row.qualitativeFeedback?.trim() ||
      row.automatedReason?.trim() ||
      (row.verdict === "agree"
        ? "Reviewer agreed with the automated score."
        : "Reviewer disagreed with the automated score."),
    verdict: row.verdict,
  }));
}
