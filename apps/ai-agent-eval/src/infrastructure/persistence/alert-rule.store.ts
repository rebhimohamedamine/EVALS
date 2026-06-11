import type { AlertRule } from "../../domain/alert-rule";
import { readCollection, updateCollection } from "./json-file-store";

const ALERT_RULES_FILE = "alert-rules.json";

export class AlertRuleStore {
  async list(projectId: string, streamId?: string): Promise<AlertRule[]> {
    return (await readCollection<AlertRule>(ALERT_RULES_FILE))
      .filter(
        (rule) =>
          rule.projectId === projectId &&
          (!streamId || rule.streamId === streamId),
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async create(rule: AlertRule): Promise<AlertRule> {
    await updateCollection<AlertRule>(ALERT_RULES_FILE, (rules) => [
      ...rules,
      rule,
    ]);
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
      >
    >,
  ): Promise<AlertRule | null> {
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

  async delete(id: string): Promise<boolean> {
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
}
