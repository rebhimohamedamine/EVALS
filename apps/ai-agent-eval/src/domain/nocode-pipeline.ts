import { v4 as uuidv4 } from "uuid";
import type { EvaluationMetricsConfig } from "./evaluation";

export type EvalConnectorId = string & { readonly __brand: "EvalConnectorId" };
export type EvalPipelineId = string & { readonly __brand: "EvalPipelineId" };

export type EvalConnectorType = "http";
export type EvalHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type EvalConnector = {
  readonly id: EvalConnectorId;
  readonly projectId: string;
  readonly name: string;
  readonly type: EvalConnectorType;
  readonly config: {
    readonly url: string;
    readonly method: EvalHttpMethod;
    readonly headers: Record<string, string>;
    readonly payloadTemplate: unknown;
    readonly responsePath: string | null;
    readonly timeoutMs: number;
    readonly retries: number;
  };
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export type EvalPipelineNodeType =
  | "entry"
  | "trigger"
  | "dataset"
  | "file_reader"
  | "benchmark"
  | "loop"
  | "code"
  | "connector"
  | "agent"
  | "evaluator"
  | "aggregator";

export type EvalPipelineNode = {
  readonly id: string;
  readonly type: EvalPipelineNodeType;
  readonly label?: string;
  readonly config: Record<string, unknown>;
  readonly x?: number;
  readonly y?: number;
};

export type EvalPipelineEdge = {
  readonly id?: string;
  readonly from: string;
  readonly to: string;
  readonly fromPort?: string;
  readonly toPort?: string;
};

export type EvalPipeline = {
  readonly id: EvalPipelineId;
  readonly projectId: string;
  readonly name: string;
  readonly description: string;
  readonly nodes: EvalPipelineNode[];
  readonly edges: EvalPipelineEdge[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
};

export type EvalPipelineNodeExecution = {
  readonly nodeId: string;
  readonly status: "running" | "success" | "error";
  readonly port?: "default" | "loop" | "done";
  readonly output?: unknown;
  readonly error?: string;
  readonly exampleId?: string;
  readonly iteration?: {
    readonly index: number;
    readonly total: number;
    readonly caseId?: string;
  };
  readonly recordedAt: Date;
};

export type EvalPipelineRunRecord = {
  readonly pipelineId: EvalPipelineId;
  readonly runId: string;
  readonly connectorId: EvalConnectorId;
  readonly datasetId: string;
  readonly projectId: string;
  readonly status?: "success" | "error";
  readonly total?: number;
  readonly passed?: number;
  readonly failed?: number;
  readonly avgScore?: number;
  readonly pipelineSnapshot?: EvalPipeline;
  readonly nodeExecutions?: EvalPipelineNodeExecution[];
  readonly createdAt: Date;
};

export type CreateEvalConnectorParams = {
  projectId?: string;
  name: string;
  config: {
    url: string;
    method?: EvalHttpMethod;
    headers?: Record<string, string>;
    payloadTemplate?: unknown;
    responsePath?: string | null;
    timeoutMs?: number;
    retries?: number;
  };
};

export type CreateEvalPipelineParams = {
  projectId?: string;
  name: string;
  description?: string;
  nodes: EvalPipelineNode[];
  edges: EvalPipelineEdge[];
};

export type PipelineEvaluatorConfig = {
  metrics: Partial<EvaluationMetricsConfig>;
  agentVersion?: string;
};

export function newEvalConnectorId(): EvalConnectorId {
  return uuidv4() as EvalConnectorId;
}

export function newEvalPipelineId(): EvalPipelineId {
  return uuidv4() as EvalPipelineId;
}

export function createEvalConnector(
  params: CreateEvalConnectorParams,
): EvalConnector {
  const now = new Date();
  return {
    id: newEvalConnectorId(),
    projectId: params.projectId?.trim() || "default",
    name: params.name,
    type: "http",
    config: {
      url: params.config.url,
      method: params.config.method ?? "POST",
      headers: params.config.headers ?? {},
      payloadTemplate: params.config.payloadTemplate ?? {},
      responsePath: params.config.responsePath ?? null,
      timeoutMs: params.config.timeoutMs ?? 300_000,
      retries: params.config.retries ?? 0,
    },
    createdAt: now,
    updatedAt: now,
  };
}

export function createEvalPipeline(
  params: CreateEvalPipelineParams,
): EvalPipeline {
  const now = new Date();
  return {
    id: newEvalPipelineId(),
    projectId: params.projectId?.trim() || "default",
    name: params.name,
    description: params.description ?? "",
    nodes: params.nodes,
    edges: params.edges,
    createdAt: now,
    updatedAt: now,
  };
}
