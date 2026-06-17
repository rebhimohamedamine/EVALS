import type { TraceRepository } from "../../domain/ports/trace-repository.port";
import { JsonFileTraceRepository } from "../persistence/json-file-trace.repository";
import { PostgresTraceRepository } from "../persistence/postgres-trace.repository";
import { ClickHouseTraceRepository } from "./clickhouse-trace.repository";
import {
  ClickHousePreferredTraceRepository,
  DualTraceRepository,
} from "./dual-trace.repository";
import { getClickHouseClient } from "./client";
import {
  resolveStorageBackend,
  type StorageBackendMode,
} from "./storage-backend";
import type postgres from "postgres";

export function createTraceRepository(params: {
  sql: postgres.Sql | undefined;
  storageBackend?: StorageBackendMode;
}): TraceRepository {
  const fallback = params.sql
    ? new PostgresTraceRepository(params.sql)
    : new JsonFileTraceRepository();

  const clickhouseClient = getClickHouseClient();
  if (!clickhouseClient) {
    return fallback;
  }

  const clickhouse = new ClickHouseTraceRepository(clickhouseClient);
  const mode = params.storageBackend ?? resolveStorageBackend();

  if (mode === "dual") {
    return new DualTraceRepository(clickhouse, fallback);
  }
  if (mode === "clickhouse") {
    return new ClickHousePreferredTraceRepository(clickhouse, fallback);
  }
  return fallback;
}
