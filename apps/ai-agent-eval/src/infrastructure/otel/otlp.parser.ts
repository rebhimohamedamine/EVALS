import { z } from "zod";
import type {
  ExportTraceServiceRequest,
  OtlpKeyValue,
  OtlpResourceSpans,
  OtlpSpan,
  ParsedOtlpBatch,
  ParsedOtlpSpan,
  ParsedOtlpTrace,
} from "./otlp.types";

const attributeValueSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.object({ stringValue: z.string() }),
    z.object({ intValue: z.string() }),
    z.object({ doubleValue: z.number() }),
    z.object({ boolValue: z.boolean() }),
    z.object({
      arrayValue: z.object({ values: z.array(attributeValueSchema) }).optional(),
    }),
  ]),
);

const exportTraceServiceRequestSchema = z.object({
  resourceSpans: z
    .array(
      z.object({
        resource: z
          .object({
            attributes: z.array(
              z.object({
                key: z.string(),
                value: attributeValueSchema,
              }),
            ).optional(),
          })
          .optional(),
        scopeSpans: z
          .array(
            z.object({
              scope: z
                .object({
                  name: z.string().optional(),
                  version: z.string().optional(),
                })
                .optional(),
              spans: z
                .array(
                  z.object({
                    traceId: z.string().min(1),
                    spanId: z.string().min(1),
                    parentSpanId: z.string().optional(),
                    name: z.string(),
                    kind: z.number().optional(),
                    startTimeUnixNano: z.string(),
                    endTimeUnixNano: z.string(),
                    attributes: z
                      .array(
                        z.object({
                          key: z.string(),
                          value: attributeValueSchema,
                        }),
                      )
                      .optional(),
                    status: z
                      .object({
                        code: z.number().optional(),
                        message: z.string().optional(),
                      })
                      .optional(),
                  }),
                )
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

function readAttributeValue(value: OtlpKeyValue["value"]): unknown {
  if ("stringValue" in value && value.stringValue !== undefined) {
    return value.stringValue;
  }
  if ("intValue" in value && value.intValue !== undefined) {
    return Number(value.intValue);
  }
  if ("doubleValue" in value && value.doubleValue !== undefined) {
    return value.doubleValue;
  }
  if ("boolValue" in value && value.boolValue !== undefined) {
    return value.boolValue;
  }
  if ("arrayValue" in value && value.arrayValue?.values) {
    return value.arrayValue.values.map((entry) =>
      readAttributeValue(entry as OtlpKeyValue["value"]),
    );
  }
  return null;
}

function attributesToRecord(attributes: OtlpKeyValue[] | undefined) {
  const record: Record<string, unknown> = {};
  for (const attribute of attributes ?? []) {
    record[attribute.key] = readAttributeValue(attribute.value);
  }
  return record;
}

function nanoToDate(nano: string): Date {
  const value = BigInt(nano);
  const millis = Number(value / 1_000_000n);
  return new Date(millis);
}

function nanoDurationMs(startNano: string, endNano: string): number {
  const start = BigInt(startNano);
  const end = BigInt(endNano);
  const diffNs = end - start;
  return Math.max(0, Number(diffNs / 1_000_000n));
}

function inferStepType(params: {
  name: string;
  attributes: Record<string, unknown>;
}): ParsedOtlpSpan["stepType"] {
  const kind = String(
    params.attributes["openinference.span.kind"] ??
      params.attributes["span.kind"] ??
      "",
  ).toLowerCase();
  if (kind.includes("llm")) return "llm_call";
  if (kind.includes("tool")) return "tool_call";
  if (kind.includes("retriev")) return "retrieval";
  if (kind.includes("agent") || kind.includes("chain")) return "reasoning";
  if (params.name.startsWith("tool.")) return "tool_call";
  if (params.name.startsWith("llm.")) return "llm_call";
  if (params.name.startsWith("retrieval.")) return "retrieval";
  return "custom";
}

function readTokenUsage(attributes: Record<string, unknown>) {
  const promptTokens = Number(
    attributes["llm.token_count.prompt"] ??
      attributes["gen_ai.usage.prompt_tokens"] ??
      0,
  );
  const completionTokens = Number(
    attributes["llm.token_count.completion"] ??
      attributes["gen_ai.usage.completion_tokens"] ??
      0,
  );
  const totalTokens = Number(
    attributes["llm.token_count.total"] ??
      attributes["gen_ai.usage.total_tokens"] ??
      promptTokens + completionTokens,
  );
  if (totalTokens <= 0) return null;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
  };
}

function parseSpan(span: OtlpSpan): ParsedOtlpSpan {
  const attributes = attributesToRecord(span.attributes);
  const startedAt = nanoToDate(span.startTimeUnixNano);
  const endedAt = nanoToDate(span.endTimeUnixNano);
  const statusCode = span.status?.code ?? 0;
  const error =
    statusCode === 2
      ? String(span.status?.message ?? "span error")
      : null;

  return {
    spanId: span.spanId,
    parentSpanId: span.parentSpanId ?? null,
    name: span.name,
    stepType: inferStepType({ name: span.name, attributes }),
    input: attributes["input.value"] ?? attributes["gen_ai.prompt"] ?? null,
    output: attributes["output.value"] ?? attributes["gen_ai.completion"] ?? null,
    error,
    latencyMs: nanoDurationMs(span.startTimeUnixNano, span.endTimeUnixNano),
    tokenUsage: readTokenUsage(attributes),
    metadata: attributes,
    startedAt,
    endedAt,
  };
}

function resolveProjectId(params: {
  resourceAttributes: Record<string, unknown>;
  rootAttributes: Record<string, unknown>;
  defaultProjectId?: string;
}): string {
  const candidate =
    params.resourceAttributes["qwery.project_id"] ??
    params.resourceAttributes["project.id"] ??
    params.rootAttributes["qwery.project_id"] ??
    params.rootAttributes["agent.id"] ??
    params.resourceAttributes["service.name"] ??
    params.defaultProjectId ??
    "default";
  return String(candidate).trim() || "default";
}

function buildTraceFromSpanGroup(params: {
  traceId: string;
  spans: OtlpSpan[];
  resourceAttributes: Record<string, unknown>;
  defaultProjectId?: string;
}): ParsedOtlpTrace | null {
  if (params.spans.length === 0) return null;

  const parsedSpans = params.spans.map(parseSpan);
  const spanIds = new Set(parsedSpans.map((span) => span.spanId));
  const rootCandidates = parsedSpans.filter(
    (span) => !span.parentSpanId || !spanIds.has(span.parentSpanId),
  );
  const root = [...rootCandidates].sort(
    (left, right) => left.startedAt.getTime() - right.startedAt.getTime(),
  )[0];
  if (!root) return null;

  const rootAttributes = root.metadata;
  const childSpans = parsedSpans
    .filter((span) => span.spanId !== root.spanId)
    .sort((left, right) => left.startedAt.getTime() - right.startedAt.getTime());

  const modelName = String(
    rootAttributes["llm.model_name"] ??
      childSpans.find((span) => span.metadata["llm.model_name"])?.metadata[
        "llm.model_name"
      ] ??
      "unknown",
  );

  const conversationId = String(
    rootAttributes["session.id"] ??
      rootAttributes["conversation.id"] ??
      params.traceId,
  );

  const agentVersion = String(
    rootAttributes["agent.version"] ?? rootAttributes["service.version"] ?? "1.0.0",
  );

  const startedAt = parsedSpans.reduce(
    (earliest, span) =>
      span.startedAt.getTime() < earliest.getTime() ? span.startedAt : earliest,
    root.startedAt,
  );
  const endedAt = parsedSpans.reduce(
    (latest, span) =>
      span.endedAt.getTime() > latest.getTime() ? span.endedAt : latest,
    root.endedAt,
  );

  const hasError = parsedSpans.some((span) => span.error !== null);

  return {
    traceId: params.traceId,
    projectId: resolveProjectId({
      resourceAttributes: params.resourceAttributes,
      rootAttributes,
      defaultProjectId: params.defaultProjectId,
    }),
    conversationId,
    agentVersion,
    modelName,
    input: root.input ?? null,
    output: root.output ?? null,
    error: hasError ? root.error ?? "trace contains span errors" : null,
    metadata: {
      ...resourceAttributesRecord(params.resourceAttributes),
      source: "otlp",
      otlpTraceId: params.traceId,
    },
    spans: childSpans,
    startedAt,
    endedAt,
  };
}

function resourceAttributesRecord(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(attributes).map(([key, value]) => [`resource.${key}`, value]),
  );
}

function groupSpansByTraceId(resourceSpans: OtlpResourceSpans[]) {
  const grouped = new Map<
    string,
    { spans: OtlpSpan[]; resourceAttributes: Record<string, unknown> }
  >();

  for (const resourceSpan of resourceSpans) {
    const resourceAttributes = attributesToRecord(
      resourceSpan.resource?.attributes,
    );
    for (const scopeSpan of resourceSpan.scopeSpans ?? []) {
      for (const span of scopeSpan.spans ?? []) {
        const existing = grouped.get(span.traceId);
        if (!existing) {
          grouped.set(span.traceId, {
            spans: [span],
            resourceAttributes,
          });
          continue;
        }
        existing.spans.push(span);
      }
    }
  }

  return grouped;
}

export function parseExportTraceServiceRequest(
  body: unknown,
): ExportTraceServiceRequest {
  return exportTraceServiceRequestSchema.parse(body) as ExportTraceServiceRequest;
}

export function parseOtlpBatch(params: {
  request: ExportTraceServiceRequest;
  defaultProjectId?: string;
}): ParsedOtlpBatch {
  const grouped = groupSpansByTraceId(params.request.resourceSpans ?? []);
  const traces: ParsedOtlpTrace[] = [];

  for (const [traceId, group] of grouped.entries()) {
    const trace = buildTraceFromSpanGroup({
      traceId,
      spans: group.spans,
      resourceAttributes: group.resourceAttributes,
      defaultProjectId: params.defaultProjectId,
    });
    if (trace) traces.push(trace);
  }

  return { traces };
}
