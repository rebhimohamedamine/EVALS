import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClickHouseClient, getClickHouseConfig } from "./client";

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const config = getClickHouseConfig();
  if (!config) {
    console.error(
      "[clickhouse] CLICKHOUSE_URL is not configured. Migration aborted.",
    );
    process.exit(1);
  }

  const schemaSql = readFileSync(join(__dirname, "schema.sql"), "utf8");
  const statements = schemaSql
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);

  const client = new ClickHouseClient(config);
  for (const statement of statements) {
    await client.exec(`${statement};`);
    console.log(`[clickhouse] Applied: ${statement.split("\n")[0]}`);
  }

  console.log("[clickhouse] Migration complete.");
}

main().catch((error) => {
  console.error("[clickhouse] Migration failed:", error);
  process.exit(1);
});
