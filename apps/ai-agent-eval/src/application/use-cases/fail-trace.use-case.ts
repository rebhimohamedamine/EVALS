import {
  failTrace,
  type FailTraceParams,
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

export type FailTraceCommand = {
  traceId: TraceId;
  apiKey: string;
} & FailTraceParams;

export type FailTraceResult = Trace;

export class FailTraceUseCase {
  constructor(private readonly repository: TraceRepository) {}

  async execute(command: FailTraceCommand): Promise<FailTraceResult> {
    const { traceId, apiKey, ...params } = command;

    const trace = await this.repository.findById(traceId, apiKey);
    if (!trace) throw new TraceNotFoundError(traceId);
    if (trace.apiKey !== apiKey) throw new TraceAccessDeniedError(traceId);

    const failed = failTrace(trace, params);
    const enriched = enrichTraceWithCost(failed);
    await this.repository.save(enriched);
    publishDashboardEvent({
      type: "trace.completed",
      projectId: enriched.projectId,
      traceId: enriched.id,
      status: enriched.status,
      costUsd: readTraceCostUsd(enriched),
    });
    return enriched;
  }
}
