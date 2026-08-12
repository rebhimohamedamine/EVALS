import { Hono } from "hono";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import { apiKeyIdForSecret } from "../queue/api-key-reference";
import { parseExportTraceServiceRequest } from "./otlp.parser";
import { decodeOtlpProtobufTraces } from "./otlp-protobuf";
import type { AuthVariables } from "../http/auth.middleware";
import { ProjectAccessDeniedError } from "../persistence/project-scope";

type OtlpVariables = AuthVariables;

export function createOtlpRoutes() {
  const app = new Hono<{ Variables: OtlpVariables }>();

  app.post("/traces", async (c) => {
    const contentType = c.req.header("content-type") ?? "";
    const isJson = contentType.includes("application/json");
    const isProtobuf = contentType.includes("application/x-protobuf");

    if (!isJson && !isProtobuf) {
      return c.json(
        {
          error:
            "Unsupported Content-Type. Use application/json or application/x-protobuf.",
        },
        415,
      );
    }

    let request;
    try {
      if (isProtobuf) {
        const bytes = Buffer.from(await c.req.arrayBuffer());
        request = parseExportTraceServiceRequest(
          decodeOtlpProtobufTraces(bytes),
        );
      } else {
        const body = await c.req.json();
        request = parseExportTraceServiceRequest(body);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Invalid OTLP payload";
      return c.json({ error: message }, 422);
    }

    const apiKey = c.get("apiKey");
    const projectId =
      c.req.header("x-evals-project-id")?.trim() ||
      c.req.header("x-qwery-project-id")?.trim() ||
      c.req.header("x-project-id")?.trim() ||
      undefined;

    try {
      const jobId = await enqueueJob({
        name: JOB_NAMES.TRACE_INGEST_OTLP,
        payload: {
          apiKeyId: apiKeyIdForSecret(apiKey),
          projectId,
          request,
        },
      });
      return c.json({ jobId, status: "queued" }, 202);
    } catch (error) {
      if (error instanceof ProjectAccessDeniedError) {
        return c.json({ error: "Forbidden" }, 403);
      }
      throw error;
    }
  });

  return app;
}
