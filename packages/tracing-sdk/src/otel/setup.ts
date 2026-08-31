export type EvalsOtelExporterOptions = {
  baseUrl: string;
  apiKey: string;
  projectId?: string;
};

/** @deprecated Use EvalsOtelExporterOptions */
export type QweryOtelExporterOptions = EvalsOtelExporterOptions;

/**
 * URL + headers for any OTLP HTTP exporter (Vercel AI, Mastra, OpenLLMetry, …).
 * Point the exporter at /v1/traces — JSON or protobuf both work.
 */
export function createEvalsOtlpExporterConfig(
  options: EvalsOtelExporterOptions,
) {
  const base = options.baseUrl.replace(/\/$/, "");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.apiKey}`,
  };
  if (options.projectId?.trim()) {
    headers["x-evals-project-id"] = options.projectId.trim();
    // Legacy alias for older collectors / docs.
    headers["x-qwery-project-id"] = options.projectId.trim();
  }
  return {
    url: `${base}/v1/traces`,
    headers,
  };
}

/** @deprecated Use createEvalsOtlpExporterConfig */
export function createQweryOtlpExporterConfig(
  options: QweryOtelExporterOptions,
) {
  return createEvalsOtlpExporterConfig(options);
}

/**
 * Best-effort Node setup using @opentelemetry/exporter-trace-otlp-http
 * and @opentelemetry/sdk-trace-node when installed as peer deps.
 */
export async function setupQweryOtel(
  options: EvalsOtelExporterOptions & {
    serviceName?: string;
  },
): Promise<{ shutdown: () => Promise<void> }> {
  return setupEvalsOtel(options);
}

export async function setupEvalsOtel(
  options: EvalsOtelExporterOptions & {
    serviceName?: string;
  },
): Promise<{ shutdown: () => Promise<void> }> {
  const config = createEvalsOtlpExporterConfig(options);

  try {
    const [
      { OTLPTraceExporter },
      { NodeTracerProvider },
      { BatchSpanProcessor },
      { resourceFromAttributes },
      { ATTR_SERVICE_NAME },
    ] = await Promise.all([
      import("@opentelemetry/exporter-trace-otlp-http"),
      import("@opentelemetry/sdk-trace-node"),
      import("@opentelemetry/sdk-trace-base"),
      import("@opentelemetry/resources"),
      import("@opentelemetry/semantic-conventions"),
    ]);

    const exporter = new OTLPTraceExporter({
      url: config.url,
      headers: config.headers,
    });

    const provider = new NodeTracerProvider({
      resource: resourceFromAttributes({
        [ATTR_SERVICE_NAME]: options.serviceName ?? "evals-agent",
        ...(options.projectId
          ? {
              "evals.project_id": options.projectId,
              "qwery.project_id": options.projectId,
            }
          : {}),
      }),
      spanProcessors: [new BatchSpanProcessor(exporter)],
    });
    provider.register();

    return {
      shutdown: async () => {
        await provider.shutdown();
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `setupEvalsOtel requires @opentelemetry/exporter-trace-otlp-http, @opentelemetry/sdk-trace-node, @opentelemetry/sdk-trace-base, @opentelemetry/resources, and @opentelemetry/semantic-conventions. (${message})`,
    );
  }
}
