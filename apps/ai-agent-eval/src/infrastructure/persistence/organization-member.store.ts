import type postgres from "postgres";
import type { OrganizationId, OrganizationMember, OrganizationRole } from "../../domain/organization";
import type { UserId } from "../../domain/user";

export class OrganizationMemberStoreRequiresPostgresError extends Error {
  constructor() {
    super("Organization membership requires a configured DATABASE_URL.");
    this.name = "OrganizationMemberStoreRequiresPostgresError";
  }
}

type OrganizationMemberRow = {
  user_id: string;
  org_id: string;
  role: OrganizationRole;
  created_at: Date;
  updated_at: Date;
};

function toOrganizationMember(row: OrganizationMemberRow): OrganizationMember {
  return {
    userId: row.user_id as UserId,
    orgId: row.org_id as OrganizationId,
    role: row.role,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class OrganizationMemberStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new OrganizationMemberStoreRequiresPostgresError();
    return this.sql;
  }

  async upsert(orgId: string, userId: string, role: OrganizationRole): Promise<OrganizationMember> {
    const sql = this.requireSql();
    const rows = await sql<OrganizationMemberRow[]>`
      INSERT INTO organization_members (user_id, org_id, role)
      VALUES (${userId}, ${orgId}, ${role})
      ON CONFLICT (user_id, org_id) DO UPDATE SET
        role = EXCLUDED.role,
        updated_at = NOW()
      RETURNING *
    `;
    return toOrganizationMember(rows[0] as OrganizationMemberRow);
  }

  async remove(orgId: string, userId: string): Promise<void> {
    const sql = this.requireSql();
    await sql`DELETE FROM organization_members WHERE org_id = ${orgId} AND user_id = ${userId}`;
  }

  async listByOrg(orgId: string): Promise<OrganizationMember[]> {
    const sql = this.requireSql();
    const rows = await sql<OrganizationMemberRow[]>`
      SELECT * FROM organization_members WHERE org_id = ${orgId} ORDER BY created_at ASC
    `;
    return rows.map(toOrganizationMember);
  }

  async listByUser(userId: string): Promise<OrganizationMember[]> {
    const sql = this.requireSql();
    const rows = await sql<OrganizationMemberRow[]>`
      SELECT * FROM organization_members WHERE user_id = ${userId} ORDER BY created_at ASC
    `;
    return rows.map(toOrganizationMember);
  }

  async findRole(orgId: string, userId: string): Promise<OrganizationRole | null> {
    const sql = this.requireSql();
    const rows = await sql<{ role: OrganizationRole }[]>`
      SELECT role FROM organization_members WHERE org_id = ${orgId} AND user_id = ${userId} LIMIT 1
    `;
    return rows[0]?.role ?? null;
  }
}
