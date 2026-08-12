import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";

const SCRYPT_KEY_LENGTH = 64;

// Password storage: random salt + scrypt, both encoded into one string so no
// separate salt column is needed. scrypt (not a fixed digest) is deliberately
// slow/memory-hard so a stolen password_hash column can't be brute-forced
// cheaply — unlike the SHA-256 hashing used below for tokens, which are
// already high-entropy random values, not something a user chose.
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEY_LENGTH);
  return `scrypt:${salt.toString("base64")}:${derived.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1] as string, "base64");
  const expected = Buffer.from(parts[2] as string, "base64");
  const actual = scryptSync(password, salt, expected.length);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

// Session tokens and API keys are already high-entropy random values, so a
// fast SHA-256 digest (not scrypt) is the right tool: it lets lookups stay a
// single indexed equality check, while a stolen DB dump still can't be
// replayed, since only the hash — never the raw secret — is ever stored.
export function generateOpaqueToken(): string {
  return randomBytes(32).toString("hex");
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
