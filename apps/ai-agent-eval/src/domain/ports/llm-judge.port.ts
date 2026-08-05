// ─── LLM Judge Port (driven side) ────────────────────────────────────────────
// Scoring code (metric-router, score-llm-metrics, red-team, simulations) asks
// an LLM to grade an interaction against a rubric, but must not know which
// provider/transport backs it. Concrete adapters (configured-llm-judge-client,
// project-llm-judge-client, judge-json-completion) implement this port.

import type { InteractionEnv, InteractionId } from "../interaction";
import type { MetricDetailValue } from "../evaluation";
import type { Rubric } from "../../rubrics";

// The interaction shape the judge grades. Structurally matches the persisted
// interactions row, but is a domain view — callers may synthesize one inline
// (see newInlineInteraction in metric-router) without touching the DB.
export type JudgeInteraction = {
  id: InteractionId;
  task_type: string;
  env: InteractionEnv;
  app: string;
  agent_name: string;
  agent_version: string;
  model_name: string;
  model_version: string | null;
  payload: unknown;
  created_at: Date;
};

export type JudgeMetricInput = {
  metricName: string;
  score: number;
  label?: string | null;
  reason?: string | null;
  details?: Record<string, MetricDetailValue>;
};

export type JudgeResponse = {
  model: string;
  overallConfidence: number | null;
  metrics: JudgeMetricInput[];
};

export interface LLMJudgeClient {
  judge(input: {
    rubric: Rubric;
    interaction: JudgeInteraction;
    prompt: { system: string; user: string };
    topLogprobs?: number;
  }): Promise<JudgeResponse>;
}
