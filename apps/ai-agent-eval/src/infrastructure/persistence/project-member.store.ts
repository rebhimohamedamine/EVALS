import type postgres from "postgres";
import type { ProjectMember, ProjectRole, UserId } from "../../domain/user";

export class ProjectMemberStoreRequiresPostgresError extends Error {
  constructor() {
    super("Project membership requires a configured DATABASE_URL.");
    this.name = "ProjectMemberStoreRequiresPostgresError";
  }
}

type ProjectMemberRow = {
  user_id: string;
  project_id: string;
  role: ProjectRole;
  created_at: Date;
  updated_at: Date;
};

function toProjectMember(row: ProjectMemberRow): ProjectMember {
  return {
    userId: row.user_id as UserId,
    projectId: row.project_id,
    role: row.role,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class ProjectMemberStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new ProjectMemberStoreRequiresPostgresError();
    return this.sql;
  }

  async upsert(projectId: string, userId: string, role: ProjectRole): Promise<ProjectMember> {
    const sql = this.requireSql();
    const rows = await sql<ProjectMemberRow[]>`
      INSERT INTO project_members (user_id, project_id, role)
      VALUES (${userId}, ${projectId}, ${role})
      ON CONFLICT (user_id, project_id) DO UPDATE SET
        role = EXCLUDED.role,
        updated_at = NOW()
      RETURNING *
    `;
    return toProjectMember(rows[0] as ProjectMemberRow);
  }

  async remove(projectId: string, userId: string): Promise<void> {
    const sql = this.requireSql();
    await sql`DELETE FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}`;
  }

  async listByProject(projectId: string): Promise<ProjectMember[]> {
    const sql = this.requireSql();
    const rows = await sql<ProjectMemberRow[]>`
      SELECT * FROM project_members WHERE project_id = ${projectId} ORDER BY created_at ASC
    `;
    return rows.map(toProjectMember);
  }

  async listByUser(userId: string): Promise<ProjectMember[]> {
    const sql = this.requireSql();
    const rows = await sql<ProjectMemberRow[]>`
      SELECT * FROM project_members WHERE user_id = ${userId} ORDER BY created_at ASC
    `;
    return rows.map(toProjectMember);
  }

  async findRole(projectId: string, userId: string): Promise<ProjectRole | null> {
    const sql = this.requireSql();
    const rows = await sql<{ role: ProjectRole }[]>`
      SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId} LIMIT 1
    `;
    return rows[0]?.role ?? null;
  }
}
