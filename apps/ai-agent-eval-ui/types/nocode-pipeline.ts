export type EvalHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type EvalConnector = {
  id: string;
  projectId: string;
  name: string;
  type: "http";
  config: {
    url: string;
    method: EvalHttpMethod;
    headers: Record<string, string>;
    payloadTemplate: unknown;
    responsePath: string | null;
    timeoutMs: number;
    retries: number;
  };
  createdAt: string;
  updatedAt: string;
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
  id: string;
  type: EvalPipelineNodeType;
  label?: string;
  config: Record<string, unknown>;
  x?: number;
  y?: number;
};

export type EvalPipelineEdge = {
  id?: string;
  from: string;
  to: string;
  fromPort?: "default" | "loop" | "done" | string;
  toPort?: string;
};

export type EvalPipeline = {
  id: string;
  projectId: string;
  name: string;
  description: string;
  nodes: EvalPipelineNode[];
  edges: EvalPipelineEdge[];
  createdAt: string;
  updatedAt: string;
};

export type EvalPipelineNodeExecution = {
  nodeId: string;
  status: "running" | "success" | "error";
  port?: "default" | "loop" | "done";
  output?: unknown;
  error?: string;
  exampleId?: string;
  iteration?: {
    index: number;
    total: number;
    caseId?: string;
  };
  recordedAt: string;
};

export type EvalPipelineRunRecord = {
  pipelineId: string;
  runId: string;
  connectorId: string;
  datasetId: string;
  projectId: string;
  status?: "success" | "error";
  total?: number;
  passed?: number;
  failed?: number;
  avgScore?: number;
  pipelineSnapshot?: EvalPipeline;
  nodeExecutions?: EvalPipelineNodeExecution[];
  createdAt: string;
};

export type CreateEvalPipelineInput = {
  projectId?: string;
  name: string;
  description?: string;
  nodes: EvalPipelineNode[];
  edges: EvalPipelineEdge[];
};

export type UpdateEvalPipelineInput = Partial<CreateEvalPipelineInput>;

export type RunEvalPipelineInput = {
  datasetId?: string;
  connectorId?: string;
  agentVersion?: string;
  metrics?: Record<string, string[]>;
};

export type RunEvalPipelineResult = {
  pipelineId: string;
  run: {
    id: string;
    datasetId: string;
    agentVersion: string;
    agentUrl: string;
    status: string;
    createdAt: string;
  };
  execution: {
    runId: string;
    total: number;
    passed: number;
    failed: number;
    avgScore: number;
    results: Array<{
      exampleId: string;
      generatedOutput: string;
      groundTruth: string;
      score: number;
      passed: boolean;
      error?: string;
    }>;
  };
};

export type TestEvalPipelineInput = {
  nodes: EvalPipelineNode[];
  edges: EvalPipelineEdge[];
  datasetId?: string;
  connectorId?: string;
  targetNodeId?: string;
};

export type TestEvalPipelineResult = {
  status: "success" | "error";
  results: Array<{
    nodeId: string;
    type: EvalPipelineNodeType;
    label?: string;
    status: "success" | "error" | "skipped";
    output?: unknown;
    error?: string;
    latencyMs: number;
  }>;
};

export type CreateEvalConnectorInput = {
  projectId?: string;
  name: string;
  config: {
    url: string;
    method: EvalHttpMethod;
    headers: Record<string, string>;
    payloadTemplate: unknown;
    responsePath?: string | null;
    timeoutMs?: number;
    retries?: number;
  };
};

export type UpdateEvalConnectorInput = {
  projectId?: string;
  name?: string;
  config?: Partial<CreateEvalConnectorInput["config"]>;
};

export type TestEvalConnectorInput = {
  input: unknown;
  context?: unknown;
  groundTruth?: unknown;
  metadata?: Record<string, unknown>;
};

export type TestEvalConnectorResult = {
  output: unknown;
  latencyMs: number;
  request: {
    url: string;
    method: EvalHttpMethod;
    headers: Record<string, string>;
    body: unknown;
  };
  response: {
    status: number;
    ok: boolean;
    body: unknown;
  };
};
