import type {
  DashboardRecord,
  DashboardRecordId,
  DashboardWidget,
} from "../../domain/dashboard-record";
import { readCollection, updateCollection } from "./json-file-store";
import { toJsonValue } from "./postgres-helpers";
import type postgres from "postgres";

const DASHBOARD_RECORDS_FILE = "dashboard-records.json";

type DashboardRecordRow = {
  id: string;
  project_id: string;
  name: string;
  owner: string;
  widgets: DashboardWidget[] | string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

function parseWidgets(value: DashboardRecordRow["widgets"]): DashboardWidget[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? (parsed as DashboardWidget[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function rowToDashboardRecord(row: DashboardRecordRow): DashboardRecord {
  return {
    id: row.id as DashboardRecordId,
    projectId: row.project_id,
    name: row.name,
    owner: row.owner,
    widgets: parseWidgets(row.widgets),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function normalizeRecord(dashboard: DashboardRecord): DashboardRecord {
  return {
    ...dashboard,
    widgets: Array.isArray(dashboard.widgets) ? dashboard.widgets : [],
  };
}

export class DashboardRecordStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async list(projectId: string): Promise<DashboardRecord[]> {
    if (!this.sql) {
      return (await readCollection<DashboardRecord>(DASHBOARD_RECORDS_FILE))
        .filter((dashboard) => dashboard.projectId === projectId)
        .map(normalizeRecord)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    }

    const rows = await this.sql<DashboardRecordRow[]>`
      SELECT *
      FROM dashboard_records
      WHERE project_id = ${projectId}
      ORDER BY updated_at DESC
    `;

    return rows.map(rowToDashboardRecord);
  }

  async findById(id: string): Promise<DashboardRecord | null> {
    if (!this.sql) {
      const dashboards = await readCollection<DashboardRecord>(DASHBOARD_RECORDS_FILE);
      const found = dashboards.find((dashboard) => dashboard.id === id);
      return found ? normalizeRecord(found) : null;
    }

    const [row] = await this.sql<DashboardRecordRow[]>`
      SELECT *
      FROM dashboard_records
      WHERE id = ${id}
      LIMIT 1
    `;
    return row ? rowToDashboardRecord(row) : null;
  }

  async create(dashboard: DashboardRecord): Promise<DashboardRecord> {
    const record = normalizeRecord(dashboard);

    if (!this.sql) {
      await updateCollection<DashboardRecord>(DASHBOARD_RECORDS_FILE, (dashboards) => [
        ...dashboards,
        record,
      ]);
      return record;
    }

    await this.sql`
      INSERT INTO dashboard_records (
        id,
        project_id,
        name,
        owner,
        widgets,
        created_at,
        updated_at
      ) VALUES (
        ${record.id},
        ${record.projectId},
        ${record.name},
        ${record.owner},
        ${this.sql.json(toJsonValue(record.widgets))},
        ${record.createdAt},
        ${record.updatedAt}
      )
    `;
    return record;
  }

  async update(
    id: string,
    patch: Partial<Pick<DashboardRecord, "name" | "widgets">>,
  ): Promise<DashboardRecord | null> {
    const existing = await this.findById(id);
    if (!existing) {
      return null;
    }

    const updated: DashboardRecord = {
      ...existing,
      name: patch.name ?? existing.name,
      widgets: patch.widgets ?? existing.widgets,
      updatedAt: new Date().toISOString(),
    };

    if (!this.sql) {
      await updateCollection<DashboardRecord>(DASHBOARD_RECORDS_FILE, (dashboards) =>
        dashboards.map((dashboard) => (dashboard.id === id ? updated : dashboard)),
      );
      return updated;
    }

    await this.sql`
      UPDATE dashboard_records
      SET
        name = ${updated.name},
        widgets = ${this.sql.json(toJsonValue(updated.widgets))},
        updated_at = ${updated.updatedAt}
      WHERE id = ${id}
    `;
    return updated;
  }
}
