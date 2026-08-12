import type postgres from "postgres";
import { v4 as uuidv4 } from "uuid";
import type { CreateUserInput, UpdateUserInput, User, UserId } from "../../domain/user";
import { hashPassword, verifyPassword } from "../security/credentials";

export class UserStoreRequiresPostgresError extends Error {
  constructor() {
    super(
      "User accounts require a configured DATABASE_URL — the JSON file store does not support authentication.",
    );
    this.name = "UserStoreRequiresPostgresError";
  }
}

export class EmailAlreadyRegisteredError extends Error {
  constructor(email: string) {
    super(`An account with email ${email} already exists`);
    this.name = "EmailAlreadyRegisteredError";
  }
}

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  is_site_admin: boolean;
  created_at: Date;
  updated_at: Date;
};

function toUser(row: UserRow): User {
  return {
    id: row.id as UserId,
    email: row.email,
    isSiteAdmin: row.is_site_admin,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class UserStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new UserStoreRequiresPostgresError();
    return this.sql;
  }

  async count(): Promise<number> {
    const sql = this.requireSql();
    const rows = await sql<{ count: string }[]>`SELECT COUNT(*)::text AS count FROM users`;
    return Number(rows[0]?.count ?? 0);
  }

  // Distinct from count() === 0: sign-up creates ordinary (non-admin) users,
  // so "an admin exists" is the real bootstrap gate, not "any user exists" —
  // otherwise the first self-service sign-up would permanently lock out
  // ever bootstrapping a real admin.
  async hasSiteAdmin(): Promise<boolean> {
    const sql = this.requireSql();
    const rows = await sql<{ exists: boolean }[]>`
      SELECT EXISTS(SELECT 1 FROM users WHERE is_site_admin = TRUE) AS exists
    `;
    return rows[0]?.exists ?? false;
  }

  async create(input: CreateUserInput): Promise<User> {
    const sql = this.requireSql();
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.findByEmail(normalizedEmail);
    if (existing) throw new EmailAlreadyRegisteredError(normalizedEmail);

    const id = uuidv4();
    const passwordHash = hashPassword(input.password);
    const rows = await sql<UserRow[]>`
      INSERT INTO users (id, email, password_hash, is_site_admin)
      VALUES (${id}, ${normalizedEmail}, ${passwordHash}, ${input.isSiteAdmin ?? false})
      RETURNING *
    `;
    return toUser(rows[0] as UserRow);
  }

  async update(id: string, input: UpdateUserInput): Promise<User | null> {
    const sql = this.requireSql();
    const existing = await this.findById(id);
    if (!existing) return null;

    if (input.email) {
      const normalizedEmail = input.email.trim().toLowerCase();
      const conflict = await this.findByEmail(normalizedEmail);
      if (conflict && conflict.id !== existing.id) {
        throw new EmailAlreadyRegisteredError(normalizedEmail);
      }
    }

    const rows = await sql<UserRow[]>`
      UPDATE users SET
        email = ${input.email ? input.email.trim().toLowerCase() : existing.email},
        password_hash = ${input.password ? hashPassword(input.password) : sql`password_hash`},
        is_site_admin = ${input.isSiteAdmin ?? existing.isSiteAdmin},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;
    return rows[0] ? toUser(rows[0]) : null;
  }

  async remove(id: string): Promise<void> {
    const sql = this.requireSql();
    await sql`DELETE FROM users WHERE id = ${id}`;
  }

  async findById(id: string): Promise<User | null> {
    const sql = this.requireSql();
    const rows = await sql<UserRow[]>`SELECT * FROM users WHERE id = ${id} LIMIT 1`;
    return rows[0] ? toUser(rows[0]) : null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const sql = this.requireSql();
    const rows = await sql<UserRow[]>`
      SELECT * FROM users WHERE LOWER(email) = ${email.trim().toLowerCase()} LIMIT 1
    `;
    return rows[0] ? toUser(rows[0]) : null;
  }

  async list(): Promise<User[]> {
    const sql = this.requireSql();
    const rows = await sql<UserRow[]>`SELECT * FROM users ORDER BY created_at ASC`;
    return rows.map(toUser);
  }

  // Returns the user only if the password verifies — never exposes the hash.
  async verifyCredentials(email: string, password: string): Promise<User | null> {
    const sql = this.requireSql();
    const rows = await sql<UserRow[]>`
      SELECT * FROM users WHERE LOWER(email) = ${email.trim().toLowerCase()} LIMIT 1
    `;
    const row = rows[0];
    if (!row) return null;
    if (!verifyPassword(password, row.password_hash)) return null;
    return toUser(row);
  }
}
