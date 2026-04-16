/**
 * PostgresPromptRepository
 *
 * CRUD for prompts + prompt_versions:
 *   upsertPrompt, createVersion, getLatestVersion,
 *   getVersionByLabel, getVersionByHash, listVersions,
 *   saveRunPrompts, getRunPrompts
 */

import postgres from 'postgres';
import { withDbRetry } from './db-retry';

// ─── Row types ────────────────────────────────────────────────────────────────

type PromptRow = {
  id: string;
  alias: string;
  description: string;
  variables: unknown; // JSONB
  created_at: Date;
  updated_at: Date;
};

type VersionRow = {
  id: string;
  prompt_id: string;
  version: number;
  template: string;
  hash: string;
  label: string | null;
  author: string | null;
  committed_at: Date;
};

// ─── Domain types ─────────────────────────────────────────────────────────────

export interface PromptRecord {
  id: string;
  alias: string;
  description: string;
  variables: PromptVariableRecord[];
  createdAt: Date;
  updatedAt: Date;
}

export interface PromptVariableRecord {
  name: string;
  type: string;
  required: boolean;
  description?: string;
}

export interface PromptVersionRecord {
  id: string;
  promptId: string;
  version: number;
  template: string;
  hash: string;
  label?: string;
  author?: string;
  committedAt: Date;
}

export interface RunPromptAttribution {
  evalRunId: string;
  promptId: string;
  promptVersionId: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseVariables(raw: unknown): PromptVariableRecord[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[]).filter(
    (v): v is PromptVariableRecord =>
      v !== null &&
      typeof v === 'object' &&
      typeof (v as Record<string, unknown>)['name'] === 'string',
  );
}

function rowToPrompt(row: PromptRow): PromptRecord {
  return {
    id: row.id,
    alias: row.alias,
    description: row.description,
    variables: parseVariables(row.variables),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToVersion(row: VersionRow): PromptVersionRecord {
  return {
    id: row.id,
    promptId: row.prompt_id,
    version: row.version,
    template: row.template,
    hash: row.hash,
    label: row.label ?? undefined,
    author: row.author ?? undefined,
    committedAt: row.committed_at,
  };
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class PostgresPromptRepository {
  constructor(private readonly sql: postgres.Sql) {}

  async upsertPrompt(prompt: {
    id: string;
    alias: string;
    description: string;
    variables: PromptVariableRecord[];
  }): Promise<PromptRecord> {
    return withDbRetry('upsertPrompt', async () => {
      const now = new Date();
      const rows = await this.sql<PromptRow[]>`
        INSERT INTO prompts (id, alias, description, variables, created_at, updated_at)
        VALUES (${prompt.id}, ${prompt.alias}, ${prompt.description},
          ${this.sql.json(JSON.parse(JSON.stringify(prompt.variables)))}, ${now}, ${now})
        ON CONFLICT (id) DO UPDATE SET
          alias       = EXCLUDED.alias,
          description = EXCLUDED.description,
          variables   = EXCLUDED.variables,
          updated_at  = EXCLUDED.updated_at
        RETURNING *
      `;
      return rowToPrompt(rows[0]!);
    });
  }

  async findPromptById(id: string): Promise<PromptRecord | null> {
    return withDbRetry('findPromptById', async () => {
      const rows = await this.sql<PromptRow[]>`SELECT * FROM prompts WHERE id = ${id}`;
      return rows[0] ? rowToPrompt(rows[0]) : null;
    });
  }

  async listPrompts(): Promise<PromptRecord[]> {
    return withDbRetry('listPrompts', async () => {
      const rows = await this.sql<PromptRow[]>`SELECT * FROM prompts ORDER BY id ASC`;
      return rows.map(rowToPrompt);
    });
  }

  async createVersion(version: {
    id: string;
    promptId: string;
    version: number;
    template: string;
    hash: string;
    label?: string;
    author?: string;
    committedAt: Date;
  }): Promise<PromptVersionRecord> {
    return withDbRetry('createVersion', async () => {
      const rows = await this.sql<VersionRow[]>`
        INSERT INTO prompt_versions (id, prompt_id, version, template, hash, label, author, committed_at)
        VALUES (${version.id}, ${version.promptId}, ${version.version}, ${version.template},
          ${version.hash}, ${version.label ?? null}, ${version.author ?? null}, ${version.committedAt})
        RETURNING *
      `;
      return rowToVersion(rows[0]!);
    });
  }

  async getLatestVersion(promptId: string): Promise<PromptVersionRecord | null> {
    return withDbRetry('getLatestVersion', async () => {
      const rows = await this.sql<VersionRow[]>`
        SELECT * FROM prompt_versions
        WHERE prompt_id = ${promptId}
        ORDER BY version DESC
        LIMIT 1
      `;
      return rows[0] ? rowToVersion(rows[0]) : null;
    });
  }

  async getVersionByNumber(promptId: string, version: number): Promise<PromptVersionRecord | null> {
    return withDbRetry('getVersionByNumber', async () => {
      const rows = await this.sql<VersionRow[]>`
        SELECT * FROM prompt_versions
        WHERE prompt_id = ${promptId} AND version = ${version}
        LIMIT 1
      `;
      return rows[0] ? rowToVersion(rows[0]) : null;
    });
  }

  async getVersionByLabel(promptId: string, label: string): Promise<PromptVersionRecord | null> {
    return withDbRetry('getVersionByLabel', async () => {
      const rows = await this.sql<VersionRow[]>`
        SELECT * FROM prompt_versions
        WHERE prompt_id = ${promptId} AND label = ${label}
        ORDER BY version DESC
        LIMIT 1
      `;
      return rows[0] ? rowToVersion(rows[0]) : null;
    });
  }

  async getVersionByHash(promptId: string, hash: string): Promise<PromptVersionRecord | null> {
    return withDbRetry('getVersionByHash', async () => {
      const rows = await this.sql<VersionRow[]>`
        SELECT * FROM prompt_versions
        WHERE prompt_id = ${promptId} AND hash = ${hash}
        ORDER BY version DESC
        LIMIT 1
      `;
      return rows[0] ? rowToVersion(rows[0]) : null;
    });
  }

  async listVersions(promptId: string): Promise<PromptVersionRecord[]> {
    return withDbRetry('listVersions', async () => {
      const rows = await this.sql<VersionRow[]>`
        SELECT * FROM prompt_versions
        WHERE prompt_id = ${promptId}
        ORDER BY version DESC
      `;
      return rows.map(rowToVersion);
    });
  }

  async setVersionLabel(promptId: string, version: number, label: string): Promise<void> {
    return withDbRetry('setVersionLabel', async () => {
      // Clear any existing usage of this label for this prompt
      await this.sql`
        UPDATE prompt_versions SET label = NULL
        WHERE prompt_id = ${promptId} AND label = ${label} AND version != ${version}
      `;
      await this.sql`
        UPDATE prompt_versions SET label = ${label}
        WHERE prompt_id = ${promptId} AND version = ${version}
      `;
    });
  }

  async getMaxVersion(promptId: string): Promise<number> {
    return withDbRetry('getMaxVersion', async () => {
      const rows = await this.sql<{ max: number | null }[]>`
        SELECT MAX(version) AS max FROM prompt_versions WHERE prompt_id = ${promptId}
      `;
      return rows[0]?.max ?? 0;
    });
  }

  // ─── Eval run attribution ──────────────────────────────────────────────────

  async saveRunPrompts(attributions: RunPromptAttribution[]): Promise<void> {
    if (attributions.length === 0) return;
    return withDbRetry('saveRunPrompts', async () => {
      for (const attr of attributions) {
        await this.sql`
          INSERT INTO eval_run_prompts (eval_run_id, prompt_id, prompt_version_id)
          VALUES (${attr.evalRunId}, ${attr.promptId}, ${attr.promptVersionId})
          ON CONFLICT (eval_run_id, prompt_id) DO UPDATE SET
            prompt_version_id = EXCLUDED.prompt_version_id
        `;
      }
    });
  }

  async getRunPrompts(evalRunId: string): Promise<
    Array<{ promptId: string; promptVersionId: string; alias: string; version: number; label?: string }>
  > {
    return withDbRetry('getRunPrompts', async () => {
      const rows = await this.sql<{
        prompt_id: string;
        prompt_version_id: string;
        alias: string;
        version: number;
        label: string | null;
      }[]>`
        SELECT erp.prompt_id, erp.prompt_version_id,
               p.alias, pv.version, pv.label
        FROM eval_run_prompts erp
        JOIN prompts p ON p.id = erp.prompt_id
        JOIN prompt_versions pv ON pv.id = erp.prompt_version_id
        WHERE erp.eval_run_id = ${evalRunId}
        ORDER BY p.id ASC
      `;
      return rows.map((row) => ({
        promptId: row.prompt_id,
        promptVersionId: row.prompt_version_id,
        alias: row.alias,
        version: row.version,
        label: row.label ?? undefined,
      }));
    });
  }
}
