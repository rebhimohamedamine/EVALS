import type {
  AdaptiveMetricFewShotExample,
  AdaptiveMetricVersion,
} from "../domain/adaptive-metric";
import type { MetricFeedback } from "../domain/metric-feedback";
import {
  llmMetricRetuneResponseSchema,
  type MetricRetuneProposal,
} from "../domain/metric-retune";
import { completeJudgeJsonPrompt } from "../infrastructure/adapters/judge-json-completion.adapter";

const RETUNE_SYSTEM_PROMPT = `You improve LLM-as-judge evaluation criteria for AI agent metrics.
Given the current criteria and human reviewer feedback on automated scores, produce revised criteria and few-shot examples.
Respond with JSON only using this schema:
{
  "criteria_prompt": "string — full updated scoring criteria",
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
}`;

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
    const userPrompt = buildRetuneUserPrompt(params);
    const raw = await completeJudgeJsonPrompt({
      system: RETUNE_SYSTEM_PROMPT,
      user: userPrompt,
    });
    if (!raw) return null;

    try {
      const parsed = llmMetricRetuneResponseSchema.parse(JSON.parse(raw));
      return {
        criteriaPrompt: parsed.criteria_prompt.trim(),
        fewShotExamples: parsed.few_shot_examples.slice(0, 12),
        systemPrompt: parsed.system_prompt?.trim() || params.activeVersion.systemPrompt,
        changelog: parsed.changelog.trim(),
        mode: "llm",
      };
    } catch {
      return null;
    }
  }

  private proposeHeuristic(params: RetuneParams): MetricRetuneProposal {
    const disagreeItems = params.feedback.filter((row) => row.verdict === "disagree");
    const correctionLines = disagreeItems
      .map((row) => row.qualitativeFeedback?.trim())
      .filter((value): value is string => Boolean(value));

    const correctionsBlock =
      correctionLines.length > 0
        ? `\n\n## Human reviewer corrections\n${correctionLines.map((line) => `- ${line}`).join("\n")}`
        : "";

    const criteriaPrompt = `${params.activeVersion.criteriaPrompt.trim()}${correctionsBlock}`.trim();
    const fewShotExamples = buildFewShotExamples(params.feedback);

    return {
      criteriaPrompt,
      fewShotExamples,
      systemPrompt: params.activeVersion.systemPrompt,
      changelog: `Heuristic retune from ${params.feedback.length} feedback items (${disagreeItems.length} corrections incorporated). Review and activate the draft before scoring production traffic.`,
      mode: "heuristic",
    };
  }
}

function buildRetuneUserPrompt(params: RetuneParams): string {
  const feedbackLines = params.feedback
    .slice(0, 50)
    .map((row, index) => {
      const parts = [
        `${index + 1}. verdict=${row.verdict}`,
        row.automatedScore !== null && row.automatedScore !== undefined
          ? `automated_score=${row.automatedScore}`
          : null,
        row.automatedReason ? `automated_reason=${JSON.stringify(row.automatedReason)}` : null,
        row.qualitativeFeedback
          ? `reviewer_note=${JSON.stringify(row.qualitativeFeedback)}`
          : null,
        row.suggestedScore !== null && row.suggestedScore !== undefined
          ? `suggested_score=${row.suggestedScore}`
          : null,
      ].filter(Boolean);
      return parts.join(" | ");
    })
    .join("\n");

  return [
    `Metric name: ${params.metricName}`,
    "",
    "Current system prompt:",
    params.activeVersion.systemPrompt,
    "",
    "Current criteria prompt:",
    params.activeVersion.criteriaPrompt,
    "",
    "Existing few-shot examples:",
    JSON.stringify(params.activeVersion.fewShotExamples, null, 2),
    "",
    "Human feedback on automated scores:",
    feedbackLines,
    "",
    "Revise the criteria and few-shot examples so future automated scores align with reviewer judgments.",
    "Preserve metric intent; incorporate disagree feedback as explicit scoring guidance.",
    "Do not auto-relax thresholds — explain tradeoffs in the changelog.",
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
