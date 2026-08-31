import type { Trace, TraceId } from "../trace";

// ─── Repository Port (driven, secondary) ─────────────────────────────────────

export type ListTracesFilter = {
  projectId?: string;
  // Restricts results to any of these project ids — used when the caller
  // didn't ask for one specific project but their identity only has access
  // to a known set (see AuthService.listAccessibleProjectIds). Ignored by
  // the ClickHouse path, which already requires a single projectId; the
  // dual-repository wrappers route a projectIds-only filter straight to
  // the fallback (postgres/in-memory) repository, which does honor it.
  projectIds?: string[];
  conversationId?: string;
  status?: 'running' | 'completed' | 'failed';
  since?: Date;
  until?: Date;
  limit?: number;
  offset?: number;
  /**
   * Dashboard reads after project-level auth: list traces by projectId only,
   * ignoring the caller's fallback api_key. Ingest keys and session callers
   * often differ (platform-issued key vs local-dev), so api_key filtering
   * would hide legitimately ingested traces.
   */
  projectScoped?: boolean;
};

export type TraceReadOptions = {
  projectScoped?: boolean;
};

export interface TraceRepository {
  save(trace: Trace): Promise<void>;
  findById(
    id: TraceId,
    apiKey: string,
    options?: TraceReadOptions,
  ): Promise<Trace | null>;
  list(apiKey: string, filter?: ListTracesFilter): Promise<Trace[]>;
}
