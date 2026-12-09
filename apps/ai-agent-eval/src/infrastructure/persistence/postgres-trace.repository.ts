import postgres from "postgres";
import type {
  TraceRepository,
  ListTracesFilter,
  TraceReadOptions,
} from "../../domain/ports/trace-repository.port";
import type { Trace, TraceId, TraceStep, TokenUsage } from "../../domain/trace";
import { isTraceOrigin, resolveTraceOrigin } from "../../domain/trace";
import { expandProjectIdsForQuery } from "./project-id-aliases";
import { inferOrgIdForApiKey } from "./project-org";
import { withDbRetry } from "./db-retry";

// ─── Row shapes ───────────────────────────────────────────────────────────────

type TraceRow = {
  id: string;
  conversation_id: string;
  project_id: string;
  agent_version: string;
  model_name: string;
  input: unknown;
  output: unknown;
  status: string;
  error: string | null;
  total_latency_ms: string;
  total_prompt_tokens: string;
  total_completion_tokens: string;
  total_tokens: string;
  metadata: Record<string, unknown>;
  api_key: string;
  started_at: Date;
  ended_at: Date | null;
  origin?: string | null;
};

type StepRow = {
  id: string;
  trace_id: string;
  parent_step_id: string | null;
  sequence: string;
  type: string;
  name: string;
  input: unknown;
  output: unknown;
  error: string | null;
  latency_ms: string;
  prompt_tokens: string | null;
  completion_tokens: string | null;
  total_tokens: string | null;
  metadata: Record<string, unknown>;
  artifacts: unknown;
  started_at: Date;
  ended_at: Date;
};

// ─── Mappers ──────────────────────────────────────────────────────────────────

function rowToStep(row: StepRow): TraceStep {
  const tokenUsage: TokenUsage | null =
    row.prompt_tokens != null
      ? {
        promptTokens: Number(row.prompt_tokens),
        completionTokens: Number(row.completion_tokens ?? 0),
        totalTokens: Number(row.total_tokens ?? 0),
      }
      : null;

  return {
    id: row.id as TraceStep["id"],
    traceId: row.trace_id as TraceId,
    parentId: row.parent_step_id,
    sequence: Number(row.sequence),
    type: row.type as TraceStep["type"],
    name: row.name,
    input: row.input,
    output: row.output,
    error: row.error,
    latencyMs: Number(row.latency_ms),
    tokenUsage,
    metadata: row.metadata,
    artifacts: Array.isArray(row.artifacts) ? row.artifacts : [],
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

function rowToTrace(row: TraceRow, steps: TraceStep[]): Trace {
  const origin = isTraceOrigin(row.origin)
    ? row.origin
    : resolveTraceOrigin({ origin: undefined, metadata: row.metadata ?? {} });
  return {
    id: row.id as TraceId,
    conversationId: row.conversation_id,
    projectId: row.project_id,
    agentVersion: row.agent_version,
    modelName: row.model_name,
    input: row.input,
    output: row.output,
    steps,
    status: row.status as Trace["status"],
    error: row.error,
    totalLatencyMs: Number(row.total_latency_ms),
    totalTokenUsage: {
      promptTokens: Number(row.total_prompt_tokens),
      completionTokens: Number(row.total_completion_tokens),
      totalTokens: Number(row.total_tokens),
    },
    metadata: {
      ...(row.metadata ?? {}),
      origin,
    },
    apiKey: row.api_key,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    origin,
  };
}

const schemaInitByClient = new WeakMap<postgres.Sql, Promise<void>>();

export async function ensureTraceSchema(sql: postgres.Sql): Promise<void> {
  const existing = schemaInitByClient.get(sql);
  if (existing) {
    await existing;
    return;
  }

  const pending = (async () => {
    const columns = await sql<{ column_name: string }[]>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'traces'
    `;

    const hasConversationId = columns.some(
      (c) => c.column_name === "conversation_id",
    );
    const hasProjectId = columns.some((c) => c.column_name === "project_id");

    // Legacy schema stored conversation values under traces.project_id.
    if (!hasConversationId && hasProjectId) {
      await sql`ALTER TABLE traces RENAME COLUMN project_id TO conversation_id`;
    }

    await sql`ALTER TABLE traces ADD COLUMN IF NOT EXISTS project_id TEXT`;
    await sql`ALTER TABLE traces ADD COLUMN IF NOT EXISTS conversation_id TEXT`;

    await sql`
      UPDATE traces
      SET conversation_id = COALESCE(NULLIF(conversation_id, ''), id)
      WHERE conversation_id IS NULL OR conversation_id = ''
    `;

    await sql`
      UPDATE traces
      SET project_id = COALESCE(
        NULLIF(metadata->>'projectId', ''),
        NULLIF(project_id, ''),
        conversation_id
      )
      WHERE project_id IS NULL OR project_id = ''
    `;

    await sql`ALTER TABLE traces ALTER COLUMN conversation_id SET NOT NULL`;
    await sql`ALTER TABLE traces ALTER COLUMN project_id SET NOT NULL`;

    await sql`DROP INDEX IF EXISTS idx_traces_project_id`;
    await sql`CREATE INDEX IF NOT EXISTS idx_traces_project_id ON traces (project_id)`;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_traces_conversation_id
      ON traces (conversation_id)
    `;

    // Ensure DB-backed project selector table exists.
    await sql`
      CREATE TABLE IF NOT EXISTS eval_projects (
        api_key      TEXT        NOT NULL,
        id           TEXT        NOT NULL,
        name         TEXT        NOT NULL,
        description  TEXT        NOT NULL DEFAULT '',
        bookmarked   BOOLEAN     NOT NULL DEFAULT FALSE,
        retention_days INTEGER   NOT NULL DEFAULT 90,
        created_at   TIMESTAMPTZ NOT NULL,
        updated_at   TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (api_key, id)
      )
    `;
    await sql`ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS bookmarked BOOLEAN NOT NULL DEFAULT FALSE`;
    await sql`ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT 90`;
    await sql`ALTER TABLE traces ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'application'`;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_eval_projects_api_key_updated_at
      ON eval_projects (api_key, updated_at DESC)
    `;
  })().catch((err) => {
    schemaInitByClient.delete(sql);
    throw err;
  });

  schemaInitByClient.set(sql, pending);
  await pending;
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class PostgresTraceRepository implements TraceRepository {
  constructor(private readonly sql: postgres.Sql) {}

  async save(trace: Trace): Promise<void> {
    await withDbRetry("saving trace", async () => {
      await ensureTraceSchema(this.sql);

      const projectName =
        typeof trace.metadata["projectName"] === "string" &&
        trace.metadata["projectName"].trim().length > 0
          ? trace.metadata["projectName"].trim()
          : trace.projectId;

      const origin = resolveTraceOrigin(trace);
      const metadata = { ...trace.metadata, origin };

      // Upsert the trace row
      await this.sql`
        INSERT INTO traces (
          id, conversation_id, project_id, agent_version, model_name,
          input, output, status, error,
          total_latency_ms,
          total_prompt_tokens, total_completion_tokens, total_tokens,
          metadata, api_key, started_at, ended_at, origin
        ) VALUES (
          ${trace.id}, ${trace.conversationId}, ${trace.projectId}, ${trace.agentVersion}, ${trace.modelName},
          ${JSON.stringify(trace.input)}, ${trace.output !== null ? JSON.stringify(trace.output) : null},
          ${trace.status}, ${trace.error},
          ${trace.totalLatencyMs},
          ${trace.totalTokenUsage.promptTokens},
          ${trace.totalTokenUsage.completionTokens},
          ${trace.totalTokenUsage.totalTokens},
          ${JSON.stringify(metadata)}, ${trace.apiKey},
          ${trace.startedAt}, ${trace.endedAt}, ${origin}
        )
        ON CONFLICT (id) DO UPDATE SET
          conversation_id         = EXCLUDED.conversation_id,
          project_id              = EXCLUDED.project_id,
          output                  = EXCLUDED.output,
          status                  = EXCLUDED.status,
          error                   = EXCLUDED.error,
          total_latency_ms        = EXCLUDED.total_latency_ms,
          total_prompt_tokens     = EXCLUDED.total_prompt_tokens,
          total_completion_tokens = EXCLUDED.total_completion_tokens,
          total_tokens            = EXCLUDED.total_tokens,
          metadata                = EXCLUDED.metadata,
          ended_at                = EXCLUDED.ended_at,
          origin                  = EXCLUDED.origin
      `;

      // org_id is NOT NULL, but ON CONFLICT ... DO UPDATE never touches it —
      // only resolve one when this project doesn't already have a row (the
      // common case, one lookup per project rather than per trace).
      const [existingProject] = await this.sql<{ org_id: string }[]>`
        SELECT org_id FROM eval_projects WHERE api_key = ${trace.apiKey} AND id = ${trace.projectId} LIMIT 1
      `;
      // Existing project's org always wins (never move a project between
      // orgs). Otherwise trust the org this exact key was actually issued
      // for over the legacy string-key inference chain — that chain exists
      // for pre-DB legacy keys, not for a properly scoped generated key.
      const orgId =
        existingProject?.org_id ??
        trace.apiKeyOrgId ??
        (await inferOrgIdForApiKey(this.sql, trace.apiKey));
      if (!orgId) {
        throw new Error(
          `Could not resolve an organization for api key while saving trace ${trace.id}`,
        );
      }

      await this.sql`
        INSERT INTO eval_projects (api_key, id, name, org_id, created_at, updated_at)
        VALUES (${trace.apiKey}, ${trace.projectId}, ${projectName}, ${orgId}, ${trace.startedAt}, ${trace.startedAt})
        ON CONFLICT (api_key, id)
        DO UPDATE SET
          name = EXCLUDED.name,
          updated_at = EXCLUDED.updated_at
      `;

      // Upsert all steps
      for (const step of trace.steps) {
        await this.sql`
          INSERT INTO trace_steps (
            id, trace_id, parent_step_id, sequence, type, name,
            input, output, error,
            latency_ms,
            prompt_tokens, completion_tokens, total_tokens,
            metadata, artifacts, started_at, ended_at
          ) VALUES (
            ${step.id}, ${step.traceId}, ${step.parentId}, ${step.sequence}, ${step.type}, ${step.name},
            ${JSON.stringify(step.input)},
            ${step.output !== null ? JSON.stringify(step.output) : null},
            ${step.error},
            ${step.latencyMs},
            ${step.tokenUsage?.promptTokens ?? null},
            ${step.tokenUsage?.completionTokens ?? null},
            ${step.tokenUsage?.totalTokens ?? null},
            ${JSON.stringify(step.metadata)},
            ${JSON.stringify(step.artifacts)},
            ${step.startedAt}, ${step.endedAt}
          )
          ON CONFLICT (id) DO NOTHING
        `;
      }
    });
  }

  async findById(
    id: TraceId,
    apiKey: string,
    options?: TraceReadOptions,
  ): Promise<Trace | null> {
    return withDbRetry("loading trace detail", async () => {
      await ensureTraceSchema(this.sql);
      const projectScoped = options?.projectScoped === true;
      const rows = await this.sql<TraceRow[]>`
        SELECT * FROM traces
        WHERE id = ${id}
          ${projectScoped ? this.sql`` : this.sql`AND api_key = ${apiKey}`}
        LIMIT 1
      `;
      const row = rows[0];
      if (!row) return null;

      const stepRows = await this.sql<StepRow[]>`
        SELECT * FROM trace_steps WHERE trace_id = ${id} ORDER BY sequence ASC
      `;

      return rowToTrace(row, stepRows.map(rowToStep));
    });
  }

  async list(apiKey: string, filter?: ListTracesFilter): Promise<Trace[]> {
    const limit = filter?.limit ?? 50;
    const offset = filter?.offset ?? 0;

    // Single query with aggregated step summaries.
    // The list view only needs step type + name (for spanCount & toolCalls).
    // Avoiding SELECT * on trace_steps eliminates loading heavy JSONB columns
    // (input, output, metadata, artifacts) which were the main latency driver.
    type ListRow = TraceRow & {
      step_summaries: Array<{ type: string; name: string }> | null;
    };

    return withDbRetry("listing traces", async () => {
      await ensureTraceSchema(this.sql);
      const projectScoped = filter?.projectScoped === true;
      const rows = await this.sql<ListRow[]>`
        SELECT
          t.*,
          COALESCE(
            json_agg(
              json_build_object('type', s.type, 'name', s.name, 'error', s.error)
              ORDER BY s.sequence
            ) FILTER (WHERE s.id IS NOT NULL),
            '[]'::json
          ) AS step_summaries
        FROM traces t
        LEFT JOIN trace_steps s ON s.trace_id = t.id
        WHERE ${projectScoped ? this.sql`TRUE` : this.sql`t.api_key = ${apiKey}`}
          ${filter?.projectId ? this.sql`AND t.project_id IN ${this.sql(expandProjectIdsForQuery(filter.projectId))}` : this.sql``}
          ${filter?.projectIds ? this.sql`AND t.project_id = ANY(${filter.projectIds})` : this.sql``}
          ${filter?.conversationId ? this.sql`AND t.conversation_id = ${filter.conversationId}` : this.sql``}
          ${filter?.status ? this.sql`AND t.status = ${filter.status}` : this.sql``}
          ${filter?.since ? this.sql`AND t.started_at >= ${filter.since}` : this.sql``}
        GROUP BY t.id
        ORDER BY t.started_at DESC
        LIMIT ${limit} OFFSET ${offset}
      `;

      return rows.map((row) => {
        // Build lightweight stub steps (only type, name, error; no payloads).
        const steps: TraceStep[] = (row.step_summaries ?? []).map((s, i) => ({
          id: '' as TraceStep['id'],
          traceId: row.id as TraceId,
          parentId: null,
          sequence: i,
          type: s.type as TraceStep['type'],
          name: s.name,
          input: null,
          output: null,
          error: (s as { type: string; name: string; error?: string | null }).error ?? null,
          latencyMs: 0,
          tokenUsage: null,
          metadata: {},
          artifacts: [],
          startedAt: row.started_at,
          endedAt: row.started_at,
        }));
        return rowToTrace(row, steps);
      });
    });
  }
}
