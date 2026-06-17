export type StorageBackendMode = "postgres" | "clickhouse" | "dual";

export function isClickHouseConfigured(): boolean {
  return Boolean(process.env["CLICKHOUSE_URL"]?.trim());
}

export function resolveStorageBackend(): StorageBackendMode {
  const raw = process.env["STORAGE_BACKEND"]?.trim().toLowerCase();
  if (raw === "postgres" || raw === "clickhouse" || raw === "dual") {
    return raw;
  }
  if (isClickHouseConfigured()) {
    return "clickhouse";
  }
  return "postgres";
}
