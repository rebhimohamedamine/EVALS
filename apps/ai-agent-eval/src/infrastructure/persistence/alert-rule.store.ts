import type { AlertRule } from "../../domain/alert-rule";
import { readCollection, updateCollection } from "./json-file-store";
import { toJsonValue } from "./postgres-helpers";
import type postgres from "postgres";

const ALERT_RULES_FILE = "alert-rules.json";

type AlertRuleRow = {
  id: string;
  project_id: string;
  stream_id: string;
  name: string;
  severity: AlertRule["severity"];
  window_minutes: number;
  enabled: boolean;
  trigger_type: string | null;
  webhook_url: string | null;
  score_threshold: number | null;
  conditions: AlertRule["conditions"];
  created_at: Date;
  updated_at: Date;
};

function rowToRule(row: AlertRuleRow): AlertRule {
  return {
    id: row.id,
    projectId: row.project_id,
    streamId: row.stream_id,
    name: row.name,
    severity: row.severity,
    windowMinutes: row.window_minutes,
    enabled: row.enabled,
    triggerType: (row.trigger_type as AlertRule["triggerType"]) ?? undefined,
    webhookUrl: row.webhook_url ?? undefined,
    scoreThreshold: row.score_threshold ?? undefined,
    conditions: row.conditions ?? [],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class AlertRuleStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async list(projectId: string, streamId?: string): Promise<AlertRule[]> {
    if (!this.sql) {
      return (await readCollection<AlertRule>(ALERT_RULES_FILE))
        .filter(
          (rule) =>
            rule.projectId === projectId &&
            (!streamId || rule.streamId === streamId),
        )
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    }

    const rows = streamId
      ? await this.sql<AlertRuleRow[]>`
          SELECT *
          FROM alert_rules
          WHERE project_id = ${projectId}
            AND stream_id = ${streamId}
          ORDER BY updated_at DESC
        `
      : await this.sql<AlertRuleRow[]>`
          SELECT *
          FROM alert_rules
          WHERE project_id = ${projectId}
          ORDER BY updated_at DESC
        `;
    return rows.map(rowToRule);
  }

  async create(rule: AlertRule): Promise<AlertRule> {
    if (!this.sql) {
      await updateCollection<AlertRule>(ALERT_RULES_FILE, (rules) => [
        ...rules,
        rule,
      ]);
      return rule;
    }

    await this.sql`
      INSERT INTO alert_rules (
        id, project_id, stream_id, name, severity, window_minutes, enabled,
        trigger_type, webhook_url, score_threshold, conditions, created_at, updated_at
      ) VALUES (
        ${rule.id},
        ${rule.projectId},
        ${rule.streamId},
        ${rule.name},
        ${rule.severity},
        ${rule.windowMinutes},
        ${rule.enabled},
        ${rule.triggerType ?? null},
        ${rule.webhookUrl ?? null},
        ${rule.scoreThreshold ?? null},
        ${this.sql.json(toJsonValue(rule.conditions))},
        ${rule.createdAt},
        ${rule.updatedAt}
      )
    `;
    return rule;
  }

  async update(
    id: string,
    update: Partial<
      Pick<
        AlertRule,
        | "name"
        | "severity"
        | "windowMinutes"
        | "enabled"
        | "conditions"
        | "triggerType"
        | "webhookUrl"
        | "scoreThreshold"
      >
    >,
  ): Promise<AlertRule | null> {
    if (!this.sql) {
      let updated: AlertRule | null = null;
      await updateCollection<AlertRule>(ALERT_RULES_FILE, (rules) =>
        rules.map((rule) => {
          if (rule.id !== id) return rule;
          updated = {
            ...rule,
            ...update,
            updatedAt: new Date().toISOString(),
          };
          return updated;
        }),
      );
      return updated;
    }

    const existing = await this.findById(id);
    if (!existing) return null;

    const next: AlertRule = {
      ...existing,
      ...update,
      updatedAt: new Date().toISOString(),
    };

    await this.sql`
      UPDATE alert_rules
      SET
        name = ${next.name},
        severity = ${next.severity},
        window_minutes = ${next.windowMinutes},
        enabled = ${next.enabled},
        trigger_type = ${next.triggerType ?? null},
        webhook_url = ${next.webhookUrl ?? null},
        score_threshold = ${next.scoreThreshold ?? null},
        conditions = ${this.sql.json(toJsonValue(next.conditions))},
        updated_at = ${next.updatedAt}
      WHERE id = ${id}
    `;
    return next;
  }

  async findById(id: string): Promise<AlertRule | null> {
    if (!this.sql) {
      const rules = await readCollection<AlertRule>(ALERT_RULES_FILE);
      return rules.find((rule) => rule.id === id) ?? null;
    }

    const [row] = await this.sql<AlertRuleRow[]>`
      SELECT * FROM alert_rules WHERE id = ${id} LIMIT 1
    `;
    return row ? rowToRule(row) : null;
  }

  async delete(id: string): Promise<boolean> {
    if (!this.sql) {
      let deleted = false;
      await updateCollection<AlertRule>(ALERT_RULES_FILE, (rules) =>
        rules.filter((rule) => {
          if (rule.id !== id) return true;
          deleted = true;
          return false;
        }),
      );
      return deleted;
    }

    const result = await this.sql`
      DELETE FROM alert_rules WHERE id = ${id}
    `;
    return result.count > 0;
  }
}
