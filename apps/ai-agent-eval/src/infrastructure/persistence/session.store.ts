import type postgres from "postgres";
import type { UserId } from "../../domain/user";
import { generateOpaqueToken, hashOpaqueToken } from "../security/credentials";

export class SessionStoreRequiresPostgresError extends Error {
  constructor() {
    super("Sessions require a configured DATABASE_URL.");
    this.name = "SessionStoreRequiresPostgresError";
  }
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export type CreatedSession = {
  token: string;
  expiresAt: string;
};

export class SessionStore {
  constructor(private readonly sql?: postgres.Sql) {}

  private requireSql(): postgres.Sql {
    if (!this.sql) throw new SessionStoreRequiresPostgresError();
    return this.sql;
  }

  async create(userId: string): Promise<CreatedSession> {
    const sql = this.requireSql();
    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await sql`
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES (${hashOpaqueToken(token)}, ${userId}, ${expiresAt})
    `;
    return { token, expiresAt: expiresAt.toISOString() };
  }

  // Returns the session's user id when the token is valid and unexpired.
  // Also bumps last_seen_at, so idle sessions are cheap to spot later.
  async findUserIdByToken(token: string): Promise<UserId | null> {
    const sql = this.requireSql();
    const rows = await sql<{ user_id: string }[]>`
      UPDATE sessions SET last_seen_at = NOW()
      WHERE token_hash = ${hashOpaqueToken(token)} AND expires_at > NOW()
      RETURNING user_id
    `;
    return (rows[0]?.user_id as UserId) ?? null;
  }

  async revoke(token: string): Promise<void> {
    const sql = this.requireSql();
    await sql`DELETE FROM sessions WHERE token_hash = ${hashOpaqueToken(token)}`;
  }

  async revokeAllForUser(userId: string): Promise<void> {
    const sql = this.requireSql();
    await sql`DELETE FROM sessions WHERE user_id = ${userId}`;
  }

  async deleteExpired(): Promise<number> {
    const sql = this.requireSql();
    const rows = await sql`DELETE FROM sessions WHERE expires_at <= NOW() RETURNING token_hash`;
    return rows.length;
  }
}
