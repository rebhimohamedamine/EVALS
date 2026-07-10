import type { AlertHistoryEntry } from "../../domain/alert-rule";
import { readCollection, updateCollection } from "./json-file-store";
import { toJsonValue } from "./postgres-helpers";
import type postgres from "postgres";

const ALERT_HISTORY_FILE = "alert-history.json";

type AlertHistoryRow = {
  id: string;
  rule_id: string;
  project_id: string;
  stream_id: string;
  trigger_type: string;
  message: string;
  payload: Record<string, unknown>;
  fired_at: Date;
  webhook_status: AlertHistoryEntry["webhookStatus"] | null;
  webhook_error: string | null;
};

function rowToEntry(row: AlertHistoryRow): AlertHistoryEntry {
  return {
    id: row.id,
    ruleId: row.rule_id,
    projectId: row.project_id,
    streamId: row.stream_id,
    triggerType: row.trigger_type as AlertHistoryEntry["triggerType"],
    message: row.message,
    payload: row.payload ?? {},
    firedAt: row.fired_at.toISOString(),
    webhookStatus: row.webhook_status ?? undefined,
    webhookError: row.webhook_error ?? undefined,
  };
}

export class AlertHistoryStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async list(projectId: string, limit = 50): Promise<AlertHistoryEntry[]> {
    if (!this.sql) {
      return (await readCollection<AlertHistoryEntry>(ALERT_HISTORY_FILE))
        .filter((entry) => entry.projectId === projectId)
        .sort((left, right) => right.firedAt.localeCompare(left.firedAt))
        .slice(0, limit);
    }

    const rows = await this.sql<AlertHistoryRow[]>`
      SELECT *
      FROM alert_history
      WHERE project_id = ${projectId}
      ORDER BY fired_at DESC
      LIMIT ${limit}
    `;
    return rows.map(rowToEntry);
  }

  async append(entry: AlertHistoryEntry): Promise<AlertHistoryEntry> {
    if (!this.sql) {
      await updateCollection<AlertHistoryEntry>(ALERT_HISTORY_FILE, (rows) => [
        entry,
        ...rows,
      ]);
      return entry;
    }

    await this.sql`
      INSERT INTO alert_history (
        id, rule_id, project_id, stream_id, trigger_type, message,
        payload, fired_at, webhook_status, webhook_error
      ) VALUES (
        ${entry.id},
        ${entry.ruleId},
        ${entry.projectId},
        ${entry.streamId},
        ${entry.triggerType},
        ${entry.message},
        ${this.sql.json(toJsonValue(entry.payload))},
        ${entry.firedAt},
        ${entry.webhookStatus ?? null},
        ${entry.webhookError ?? null}
      )
    `;
    return entry;
  }
}
