export type OtlpAttributeValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue?: { values: OtlpAttributeValue[] } };

export type OtlpKeyValue = {
  key: string;
  value: OtlpAttributeValue;
};

export type OtlpResource = {
  attributes?: OtlpKeyValue[];
};

export type OtlpScope = {
  name?: string;
  version?: string;
};

export type OtlpSpanStatus = {
  code?: number;
  message?: string;
};

export type OtlpSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind?: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes?: OtlpKeyValue[];
  status?: OtlpSpanStatus;
  events?: Array<{
    name: string;
    timeUnixNano?: string;
    attributes?: OtlpKeyValue[];
  }>;
};

export type OtlpScopeSpans = {
  scope?: OtlpScope;
  spans?: OtlpSpan[];
};

export type OtlpResourceSpans = {
  resource?: OtlpResource;
  scopeSpans?: OtlpScopeSpans[];
};

export type ExportTraceServiceRequest = {
  resourceSpans?: OtlpResourceSpans[];
};

export type ParsedOtlpBatch = {
  traces: ParsedOtlpTrace[];
};

export type ParsedOtlpTrace = {
  traceId: string;
  projectId: string;
  conversationId: string;
  agentVersion: string;
  modelName: string;
  input: unknown;
  output: unknown;
  error: string | null;
  origin: "application" | "evaluation" | "simulation" | "playground";
  metadata: Record<string, unknown>;
  spans: ParsedOtlpSpan[];
  startedAt: Date;
  endedAt: Date;
};

export type ParsedOtlpSpan = {
  spanId: string;
  parentSpanId: string | null;
  name: string;
  stepType: "llm_call" | "tool_call" | "retrieval" | "reasoning" | "custom";
  input: unknown;
  output: unknown;
  error: string | null;
  latencyMs: number;
  tokenUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  } | null;
  metadata: Record<string, unknown>;
  startedAt: Date;
  endedAt: Date;
};
