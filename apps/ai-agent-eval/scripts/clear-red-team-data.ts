import postgres from "postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function loadDatabaseUrl(): string {
  const envPath = join(import.meta.dir, "../.env");
  const content = readFileSync(envPath, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("DATABASE_URL=")) {
      return trimmed.slice("DATABASE_URL=".length).trim();
    }
  }
  throw new Error("DATABASE_URL not found in .env");
}

const sql = postgres(loadDatabaseUrl());

const runs = await sql`DELETE FROM red_team_runs`;
const banks = await sql`DELETE FROM red_team_synthesized_scenarios`;

console.log(`Deleted red_team_runs rows: ${runs.count}`);
console.log(`Deleted red_team_synthesized_scenarios rows: ${banks.count}`);

await sql.end();
