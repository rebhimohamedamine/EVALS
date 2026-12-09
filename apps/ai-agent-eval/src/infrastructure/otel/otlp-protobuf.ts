import { createRequire } from "node:module";
import type { ExportTraceServiceRequest, OtlpKeyValue } from "./otlp.types";

type ProtoAny = Record<string, unknown>;

const require = createRequire(import.meta.url);

function bytesToBase64OrHex(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString("base64");
  }
  if (Buffer.isBuffer(value)) {
    return value.toString("base64");
  }
  if (value && typeof value === "object" && "data" in (value as object)) {
    const data = (value as { data?: number[] }).data;
    if (Array.isArray(data)) return Buffer.from(data).toString("base64");
  }
  return String(value ?? "");
}

function mapAttributeValue(value: unknown): OtlpKeyValue["value"] {
  if (!value || typeof value !== "object") {
    return { stringValue: String(value ?? "") };
  }
  const record = value as ProtoAny;
  if (typeof record.stringValue === "string") {
    return { stringValue: record.stringValue };
  }
  if (record.intValue !== undefined && record.intValue !== null) {
    return { intValue: String(record.intValue) };
  }
  if (typeof record.doubleValue === "number") {
    return { doubleValue: record.doubleValue };
  }
  if (typeof record.boolValue === "boolean") {
    return { boolValue: record.boolValue };
  }
  if (record.arrayValue && typeof record.arrayValue === "object") {
    const values = (record.arrayValue as { values?: unknown[] }).values ?? [];
    return {
      arrayValue: {
        values: values.map((entry) => mapAttributeValue(entry)),
      },
    };
  }
  return { stringValue: JSON.stringify(value) };
}

function mapAttributes(attributes: unknown): OtlpKeyValue[] | undefined {
  if (!Array.isArray(attributes)) return undefined;
  return attributes.map((attribute) => {
    const item = attribute as ProtoAny;
    return {
      key: String(item.key ?? ""),
      value: mapAttributeValue(item.value),
    };
  });
}

/**
 * Convert a protobuf-decoded ExportTraceServiceRequest (bytes IDs, etc.)
 * into the JSON-shaped request our Zod parser already accepts.
 */
export function protobufRequestToJson(
  decoded: unknown,
): ExportTraceServiceRequest {
  const root = (decoded ?? {}) as ProtoAny;
  const resourceSpans = Array.isArray(root.resourceSpans)
    ? root.resourceSpans
    : [];

  return {
    resourceSpans: resourceSpans.map((resourceSpan) => {
      const rs = resourceSpan as ProtoAny;
      const resource = rs.resource as ProtoAny | undefined;
      const scopeSpans = Array.isArray(rs.scopeSpans) ? rs.scopeSpans : [];

      return {
        resource: resource
          ? { attributes: mapAttributes(resource.attributes) }
          : undefined,
        scopeSpans: scopeSpans.map((scopeSpan) => {
          const ss = scopeSpan as ProtoAny;
          const scope = ss.scope as ProtoAny | undefined;
          const spans = Array.isArray(ss.spans) ? ss.spans : [];
          return {
            scope: scope
              ? {
                  name: typeof scope.name === "string" ? scope.name : undefined,
                  version:
                    typeof scope.version === "string" ? scope.version : undefined,
                }
              : undefined,
            spans: spans.map((span) => {
              const s = span as ProtoAny;
              const status = s.status as ProtoAny | undefined;
              return {
                traceId: bytesToBase64OrHex(s.traceId),
                spanId: bytesToBase64OrHex(s.spanId),
                parentSpanId: s.parentSpanId
                  ? bytesToBase64OrHex(s.parentSpanId)
                  : undefined,
                name: String(s.name ?? "span"),
                kind: typeof s.kind === "number" ? s.kind : undefined,
                startTimeUnixNano: String(s.startTimeUnixNano ?? "0"),
                endTimeUnixNano: String(s.endTimeUnixNano ?? "0"),
                attributes: mapAttributes(s.attributes),
                status: status
                  ? {
                      code:
                        typeof status.code === "number" ? status.code : undefined,
                      message:
                        typeof status.message === "string"
                          ? status.message
                          : undefined,
                    }
                  : undefined,
                events: Array.isArray(s.events)
                  ? s.events.map((event) => {
                      const e = event as ProtoAny;
                      return {
                        name: String(e.name ?? ""),
                        timeUnixNano:
                          e.timeUnixNano === undefined
                            ? undefined
                            : String(e.timeUnixNano),
                        attributes: mapAttributes(e.attributes),
                      };
                    })
                  : undefined,
              };
            }),
          };
        }),
      };
    }),
  };
}

/**
 * Decode OTLP/protobuf ExportTraceServiceRequest bytes using the
 * generated protobuf types shipped with @opentelemetry/otlp-transformer@0.55.
 */
export function decodeOtlpProtobufTraces(
  body: Uint8Array | Buffer,
): ExportTraceServiceRequest {
  const root = require("@opentelemetry/otlp-transformer/build/src/generated/root") as {
    opentelemetry: {
      proto: {
        collector: {
          trace: {
            v1: {
              ExportTraceServiceRequest: {
                decode: (buf: Uint8Array) => unknown;
                toObject: (
                  message: unknown,
                  options?: Record<string, unknown>,
                ) => unknown;
              };
            };
          };
        };
      };
    };
  };

  const type =
    root.opentelemetry.proto.collector.trace.v1.ExportTraceServiceRequest;
  const message = type.decode(
    body instanceof Buffer ? body : Buffer.from(body),
  );
  const object = type.toObject(message, {
    longs: String,
    enums: Number,
    bytes: Buffer,
    defaults: false,
    arrays: true,
    objects: true,
  });
  return protobufRequestToJson(object);
}
