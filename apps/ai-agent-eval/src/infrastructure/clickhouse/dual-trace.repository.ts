import type {
  ListTracesFilter,
  TraceReadOptions,
  TraceRepository,
} from "../../domain/ports/trace-repository.port";
import type { Trace, TraceId } from "../../domain/trace";
import { ClickHouseTenancyError } from "./query-builder";
import type { ClickHouseTraceRepository } from "./clickhouse-trace.repository";

export class DualTraceRepository implements TraceRepository {
  constructor(
    private readonly clickhouse: ClickHouseTraceRepository,
    private readonly fallback: TraceRepository,
  ) {}

  async save(trace: Trace): Promise<void> {
    await Promise.all([
      this.clickhouse.save(trace),
      this.fallback.save(trace),
    ]);
  }

  async findById(
    id: TraceId,
    apiKey: string,
    options?: TraceReadOptions,
  ): Promise<Trace | null> {
    try {
      const trace = await this.clickhouse.findById(id, apiKey, options);
      if (trace) return trace;
    } catch {
      // Fall through to postgres/json.
    }
    return this.fallback.findById(id, apiKey, options);
  }

  async list(apiKey: string, filter?: ListTracesFilter): Promise<Trace[]> {
    if (filter?.projectId) {
      try {
        const traces = await this.clickhouse.list(apiKey, filter);
        if (traces.length > 0) return traces;
      } catch (error) {
        if (error instanceof ClickHouseTenancyError) throw error;
      }
      return this.fallback.list(apiKey, filter);
    }
    return this.fallback.list(apiKey, filter);
  }
}

export class ClickHousePreferredTraceRepository implements TraceRepository {
  constructor(
    private readonly clickhouse: ClickHouseTraceRepository,
    private readonly fallback: TraceRepository,
  ) {}

  async save(trace: Trace): Promise<void> {
    await this.clickhouse.save(trace);
  }

  async findById(
    id: TraceId,
    apiKey: string,
    options?: TraceReadOptions,
  ): Promise<Trace | null> {
    try {
      const trace = await this.clickhouse.findById(id, apiKey, options);
      if (trace) return trace;
    } catch {
      // Fall through.
    }
    return this.fallback.findById(id, apiKey, options);
  }

  async list(apiKey: string, filter?: ListTracesFilter): Promise<Trace[]> {
    if (!filter?.projectId) {
      return this.fallback.list(apiKey, filter);
    }
    try {
      const traces = await this.clickhouse.list(apiKey, filter);
      if (traces.length > 0) return traces;
    } catch (error) {
      if (error instanceof ClickHouseTenancyError) throw error;
    }
    return this.fallback.list(apiKey, filter);
  }
}
