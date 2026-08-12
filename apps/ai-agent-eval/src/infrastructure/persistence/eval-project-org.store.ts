import type postgres from "postgres";

export class EvalProjectOrgStoreRequiresPostgresError extends Error {
  constructor() {
    super("Project ownership lookups require a configured DATABASE_URL.");
    this.name = "EvalProjectOrgStoreRequiresPostgresError";
  }
}

// Bridges the legacy eval_projects registry (keyed by api_key/id, owns
// org_id) to the auth layer, which otherwise never touches that table —
// AuthService only reads users/sessions/api_keys/project_members/
// organizations/organization_members. This is the one place it needs to
// know "which org owns this project" for the org-admin project-role bypass.
export class EvalProjectOrgStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new EvalProjectOrgStoreRequiresPostgresError();
    return this.sql;
  }

  // project_members.project_id (and therefore effectiveProjectRole's
  // projectId param) carries no api_key context, so this takes the
  // earliest-created eval_projects row for that id — consistent with the
  // rest of the codebase already treating a project id as effectively
  // globally unique in practice.
  async findOrgId(projectId: string): Promise<string | null> {
    const sql = this.requireSql();
    const rows = await sql<{ org_id: string }[]>`
      SELECT org_id FROM eval_projects WHERE id = ${projectId} ORDER BY created_at ASC LIMIT 1
    `;
    return rows[0]?.org_id ?? null;
  }

  // The reverse of findOrgId — every project id owned by any of these orgs.
  // Used to turn "orgs I'm a member of" into "projects I may see" for
  // listing endpoints (connectors, pipelines, datasets, ...) that only carry
  // a project_id column and have no org awareness of their own.
  async listProjectIdsByOrgIds(orgIds: string[]): Promise<string[]> {
    if (orgIds.length === 0) return [];
    const sql = this.requireSql();
    const rows = await sql<{ id: string }[]>`
      SELECT id FROM eval_projects WHERE org_id = ANY(${orgIds})
    `;
    return rows.map((row) => row.id);
  }
}
