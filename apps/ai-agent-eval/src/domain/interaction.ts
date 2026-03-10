import { v4 as uuidv4 } from "uuid";
import type { MetricName } from "./evaluation";

export type InteractionId = string & { readonly __brand: "InteractionId" };
export type InteractionEvalId = string & {
  readonly __brand: "InteractionEvalId";
};

export function newInteractionId(): InteractionId {
  return uuidv4() as InteractionId;
}

export function newInteractionEvalId(): InteractionEvalId {
  return uuidv4() as InteractionEvalId;
}

export type InteractionEnv = "prod" | "staging" | "dev" | (string & {});

export type Interaction = {
  id: InteractionId;
  timestamp: Date;

  tenantId: string | null;
  app: string;
  env: InteractionEnv;

  agentName: string;
  agentVersion: string;

  modelName: string;
  modelVersion: string | null;

  sessionId: string | null;
  turnIndex: number | null;
  taskType: string;

  /**
   * Original logged event as received from the agent host.
   * This should contain user/assistant messages, tools, timings, etc.
   */
  payload: unknown;
};

export type InteractionEval = {
  id: InteractionEvalId;
  interactionId: InteractionId;

  metricName: MetricName | string;
  rubricId: string;
  rubricVersion: string;
  judgeModel: string | null;

  score: number;
  label: string | null;
  reason: string | null;
  details: Record<string, unknown>;

  createdAt: Date;
};
