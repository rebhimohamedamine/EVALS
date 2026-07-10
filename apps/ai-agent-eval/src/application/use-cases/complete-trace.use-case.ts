import {
  completeTrace,
  type CompleteTraceParams,
  type Trace,
  type TraceId,
} from "../../domain/trace";
import {
  enrichTraceWithCost,
  readTraceCostUsd,
} from "../enrichment/cost-enrichment";
import type { TraceRepository } from "../../domain/ports/trace-repository.port";
import { TraceNotFoundError, TraceAccessDeniedError } from "../errors";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import { scheduleMonitorEvalsForCompletedTrace } from "../../infrastructure/monitors/monitor-trace-listener";

export type CompleteTraceCommand = {
  traceId: TraceId;
  apiKey: string;
} & CompleteTraceParams;

export type CompleteTraceResult = Trace;

export class CompleteTraceUseCase {
  constructor(private readonly repository: TraceRepository) {}

  async execute(command: CompleteTraceCommand): Promise<CompleteTraceResult> {
    const { traceId, apiKey, ...params } = command;

    const trace = await this.repository.findById(traceId, apiKey);
    if (!trace) throw new TraceNotFoundError(traceId);
    if (trace.apiKey !== apiKey) throw new TraceAccessDeniedError(traceId);

    const completed = completeTrace(trace, params);
    const enriched = enrichTraceWithCost(completed);
    await this.repository.save(enriched);
    publishDashboardEvent({
      type: "trace.completed",
      projectId: enriched.projectId,
      traceId: enriched.id,
      status: enriched.status,
      costUsd: readTraceCostUsd(enriched),
    });
    await scheduleMonitorEvalsForCompletedTrace({
      projectId: enriched.projectId,
      traceId: enriched.id,
      apiKey,
    });
    return enriched;
  }
}
