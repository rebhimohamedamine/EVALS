import type postgres from "postgres";
import { v4 as uuidv4 } from "uuid";
import type { ApiKey } from "../../domain/user";
import { generateOpaqueToken, hashOpaqueToken } from "../security/credentials";

export class ApiKeyStoreRequiresPostgresError extends Error {
  constructor() {
    super("API keys require a configured DATABASE_URL.");
    this.name = "ApiKeyStoreRequiresPostgresError";
  }
}

type ApiKeyRow = {
  id: string;
  name: string;
  project_id: string | null;
  org_id: string | null;
  created_by: string | null;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
};

function toApiKey(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    name: row.name,
    projectId: row.project_id,
    orgId: row.org_id,
    createdBy: (row.created_by as ApiKey["createdBy"]) ?? null,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
  };
}

export type CreatedApiKey = {
  key: ApiKey;
  secret: string;
};

export type ResolvedApiKey = {
  id: string;
  projectId: string | null;
  orgId: string | null;
};

export class ApiKeyStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new ApiKeyStoreRequiresPostgresError();
    return this.sql;
  }

  // A key is scoped to at most one of projectId/orgId (enforced by the
  // api_keys_project_xor_org_scope CHECK constraint) — never both, and
  // either or neither may be set (neither = fully unrestricted).
  async create(input: {
    name: string;
    projectId?: string | null;
    orgId?: string | null;
    createdBy: string | null;
  }): Promise<CreatedApiKey> {
    const sql = this.requireSql();
    const id = uuidv4();
    const secret = generateOpaqueToken();
    const rows = await sql<ApiKeyRow[]>`
      INSERT INTO api_keys (id, key_hash, name, project_id, org_id, created_by)
      VALUES (${id}, ${hashOpaqueToken(secret)}, ${input.name}, ${input.projectId ?? null}, ${input.orgId ?? null}, ${input.createdBy})
      RETURNING *
    `;
    return { key: toApiKey(rows[0] as ApiKeyRow), secret };
  }

  // Returns the key's id + scope only if it exists and isn't revoked. Also
  // bumps last_used_at.
  async resolve(secret: string): Promise<ResolvedApiKey | null> {
    const sql = this.requireSql();
    const rows = await sql<{ id: string; project_id: string | null; org_id: string | null }[]>`
      UPDATE api_keys SET last_used_at = NOW()
      WHERE key_hash = ${hashOpaqueToken(secret)} AND revoked_at IS NULL
      RETURNING id, project_id, org_id
    `;
    const row = rows[0];
    return row ? { id: row.id, projectId: row.project_id, orgId: row.org_id } : null;
  }

  async list(filter?: { projectId?: string; orgId?: string }): Promise<ApiKey[]> {
    const sql = this.requireSql();
    const rows = filter?.projectId
      ? await sql<ApiKeyRow[]>`
          SELECT * FROM api_keys WHERE project_id = ${filter.projectId} ORDER BY created_at DESC
        `
      : filter?.orgId
        ? await sql<ApiKeyRow[]>`
            SELECT * FROM api_keys WHERE org_id = ${filter.orgId} ORDER BY created_at DESC
          `
        : await sql<ApiKeyRow[]>`SELECT * FROM api_keys ORDER BY created_at DESC`;
    return rows.map(toApiKey);
  }

  async findById(id: string): Promise<ApiKey | null> {
    const sql = this.requireSql();
    const rows = await sql<ApiKeyRow[]>`SELECT * FROM api_keys WHERE id = ${id} LIMIT 1`;
    return rows[0] ? toApiKey(rows[0]) : null;
  }

  async revoke(id: string): Promise<void> {
    const sql = this.requireSql();
    await sql`UPDATE api_keys SET revoked_at = NOW() WHERE id = ${id} AND revoked_at IS NULL`;
  }
}
