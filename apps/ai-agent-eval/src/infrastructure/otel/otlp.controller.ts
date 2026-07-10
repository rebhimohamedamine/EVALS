import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import { apiKeyIdForSecret } from "../queue/api-key-reference";
import { parseExportTraceServiceRequest } from "./otlp.parser";
import type { AuthVariables } from "../http/auth.middleware";
import { ProjectAccessDeniedError } from "../persistence/project-scope";

type OtlpVariables = AuthVariables;

export function createOtlpRoutes() {
  const app = new Hono<{ Variables: OtlpVariables }>();

  app.post("/traces", async (c) => {
    const contentType = c.req.header("content-type") ?? "";
    if (
      !contentType.includes("application/json") &&
      !contentType.includes("application/x-protobuf")
    ) {
      return c.json(
        { error: "Unsupported Content-Type. Use application/json for OTLP/JSON." },
        415,
      );
    }

    if (contentType.includes("application/x-protobuf")) {
      return c.json(
        { error: "OTLP/protobuf is not supported yet. Send application/json." },
        415,
      );
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    let request;
    try {
      request = parseExportTraceServiceRequest(body);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Invalid OTLP payload";
      return c.json({ error: message }, 422);
    }

    const apiKey = c.get("apiKey");
    const projectId =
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
