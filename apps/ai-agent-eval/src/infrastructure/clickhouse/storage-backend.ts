export type StorageBackendMode = "postgres" | "clickhouse" | "dual";

export function isClickHouseConfigured(): boolean {
  return Boolean(process.env["CLICKHOUSE_URL"]?.trim());
}

// Integration tests provision Postgres only — trace fallback stays test-only.
export function isPostgresOnlyTraceStorageAllowed(): boolean {
  return (
    process.env["NODE_ENV"] === "test" || process.env["VITEST"] === "true"
  );
}

export function assertClickHouseRequired(): void {
  if (isClickHouseConfigured()) return;
  if (isPostgresOnlyTraceStorageAllowed()) return;
  throw new Error(
    "CLICKHOUSE_URL is required — trace telemetry is stored in ClickHouse. " +
      "Start ClickHouse (e.g. docker compose up -d clickhouse) and set CLICKHOUSE_URL.",
  );
}

export function resolveStorageBackend(): StorageBackendMode {
  const raw = process.env["STORAGE_BACKEND"]?.trim().toLowerCase();

  if (raw === "postgres") {
    if (!isPostgresOnlyTraceStorageAllowed()) {
      throw new Error(
        "STORAGE_BACKEND=postgres is only supported in tests. " +
          "Set CLICKHOUSE_URL and use dual (recommended) or clickhouse.",
      );
    }
    return "postgres";
  }

  if (raw === "clickhouse" || raw === "dual") {
    assertClickHouseRequired();
    return raw;
  }

  if (isClickHouseConfigured()) {
    return "dual";
  }

  if (isPostgresOnlyTraceStorageAllowed()) {
    return "postgres";
  }

  assertClickHouseRequired();
  return "clickhouse";
}
