import type postgres from "postgres";
import type { AlertWindowMetricsQuery } from "../../application/alerts/alert-window-metrics";
import { getClickHouseClient } from "../clickhouse/client";
import {
  resolveStorageBackend,
  type StorageBackendMode,
} from "../clickhouse/storage-backend";
import { ClickHouseAlertWindowMetricsQuery } from "./clickhouse-alert-window-metrics";
import { PostgresAlertWindowMetricsQuery } from "./postgres-alert-window-metrics";

export function createAlertWindowMetricsQuery(params: {
  sql: postgres.Sql;
  storageBackend?: StorageBackendMode;
}): AlertWindowMetricsQuery {
  const postgresQuery = new PostgresAlertWindowMetricsQuery(params.sql);
  const clickhouseClient = getClickHouseClient();
  if (!clickhouseClient) return postgresQuery;

  const mode = params.storageBackend ?? resolveStorageBackend();
  if (mode === "postgres") return postgresQuery;

  const clickhouseQuery = new ClickHouseAlertWindowMetricsQuery(clickhouseClient);
  if (mode === "clickhouse") return clickhouseQuery;

  return {
    async queryWindow(query) {
      try {
        return await clickhouseQuery.queryWindow(query);
      } catch {
        return postgresQuery.queryWindow(query);
      }
    },
  };
}
