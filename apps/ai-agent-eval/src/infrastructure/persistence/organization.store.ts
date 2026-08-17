import type postgres from "postgres";
import { v4 as uuidv4 } from "uuid";
import type { CreateOrganizationInput, Organization, OrganizationId } from "../../domain/organization";

export class OrganizationStoreRequiresPostgresError extends Error {
  constructor() {
    super("Organizations require a configured DATABASE_URL.");
    this.name = "OrganizationStoreRequiresPostgresError";
  }
}

export class OrganizationNameTakenError extends Error {
  constructor(name: string) {
    super(`An organization named "${name}" already exists`);
    this.name = "OrganizationNameTakenError";
  }
}

type OrganizationRow = {
  id: string;
  name: string;
  created_at: Date;
  updated_at: Date;
};

function toOrganization(row: OrganizationRow): Organization {
  return {
    id: row.id as OrganizationId,
    name: row.name,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class OrganizationStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new OrganizationStoreRequiresPostgresError();
    return this.sql;
  }

  async create(input: CreateOrganizationInput): Promise<Organization> {
    const sql = this.requireSql();
    const name = input.name.trim();
    const existing = await this.findByName(name);
    if (existing) throw new OrganizationNameTakenError(name);

    const id = uuidv4();
    const rows = await sql<OrganizationRow[]>`
      INSERT INTO organizations (id, name)
      VALUES (${id}, ${name})
      RETURNING *
    `;
    return toOrganization(rows[0] as OrganizationRow);
  }

  async findById(id: string): Promise<Organization | null> {
    const sql = this.requireSql();
    const rows = await sql<OrganizationRow[]>`SELECT * FROM organizations WHERE id = ${id} LIMIT 1`;
    return rows[0] ? toOrganization(rows[0]) : null;
  }

  async findByIds(ids: string[]): Promise<Organization[]> {
    if (ids.length === 0) return [];
    const sql = this.requireSql();
    const rows = await sql<OrganizationRow[]>`
      SELECT * FROM organizations WHERE id IN ${sql(ids)} ORDER BY created_at ASC
    `;
    return rows.map(toOrganization);
  }

  async findByName(name: string): Promise<Organization | null> {
    const sql = this.requireSql();
    const rows = await sql<OrganizationRow[]>`
      SELECT * FROM organizations WHERE LOWER(name) = ${name.trim().toLowerCase()} LIMIT 1
    `;
    return rows[0] ? toOrganization(rows[0]) : null;
  }

  async list(): Promise<Organization[]> {
    const sql = this.requireSql();
    const rows = await sql<OrganizationRow[]>`SELECT * FROM organizations ORDER BY created_at ASC`;
    return rows.map(toOrganization);
  }

  async update(id: string, input: CreateOrganizationInput): Promise<Organization | null> {
    const sql = this.requireSql();
    const name = input.name.trim();
    const existing = await this.findByName(name);
    if (existing && existing.id !== id) throw new OrganizationNameTakenError(name);

    const rows = await sql<OrganizationRow[]>`
      UPDATE organizations
      SET name = ${name}, updated_at = now()
      WHERE id = ${id}
      RETURNING *
    `;
    return rows[0] ? toOrganization(rows[0]) : null;
  }
}
