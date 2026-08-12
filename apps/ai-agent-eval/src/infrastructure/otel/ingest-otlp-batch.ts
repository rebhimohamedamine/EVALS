import {
  enrichTraceWithCost,
  readTraceCostUsd,
} from "../../application/enrichment/cost-enrichment";
import { getContainer } from "../container";
import { publishDashboardEvent } from "../events/dashboard-event-bus";
import { scheduleMonitorEvalsForCompletedTrace } from "../monitors/monitor-trace-listener";
import { assertProjectAccess } from "../persistence/project-scope";
import { parseOtlpBatch } from "./otlp.parser";
import type { ExportTraceServiceRequest } from "./otlp.types";
import { mapOtlpTraceToDomain } from "./otlp-to-trace.mapper";

export async function ingestOtlpBatch(params: {
  apiKey: string;
  request: ExportTraceServiceRequest;
  projectId?: string;
}): Promise<{ traceIds: string[] }> {
  const { traceRepository } = getContainer();
  const batch = parseOtlpBatch({
    request: params.request,
    defaultProjectId: params.projectId,
  });

  const traceIds: string[] = [];

  for (const parsed of batch.traces) {
    assertProjectAccess({ apiKey: params.apiKey, projectId: parsed.projectId });
    let trace = mapOtlpTraceToDomain({
      parsed,
      apiKey: params.apiKey,
    });
    trace = enrichTraceWithCost(trace);
    await traceRepository.save(trace);
    traceIds.push(trace.id);
    publishDashboardEvent({
      type: "trace.completed",
      projectId: trace.projectId,
      traceId: trace.id,
      status: trace.status,
      costUsd: readTraceCostUsd(trace),
    });
    // Match REST /complete: online monitors fire for finished OTLP traces too.
    await scheduleMonitorEvalsForCompletedTrace({
      projectId: trace.projectId,
      traceId: trace.id,
      apiKey: params.apiKey,
    });
  }

  return { traceIds };
}
