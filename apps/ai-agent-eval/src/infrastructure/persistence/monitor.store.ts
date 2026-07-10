import type { Monitor, MonitorId } from "../../domain/monitor";
import { readCollection, updateCollection } from "./json-file-store";
import type postgres from "postgres";

const MONITORS_FILE = "monitors.json";

function rowToMonitor(row: {
  id: string;
  project_id: string;
  stream_id: string;
  name: string;
  rubric_id: string | null;
  metric_pack_id: string | null;
  sample_rate: number;
  enabled: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}): Monitor {
  return {
    id: row.id as MonitorId,
    projectId: row.project_id,
    streamId: row.stream_id,
    name: row.name,
    rubricId: row.rubric_id,
    metricPackId: row.metric_pack_id,
    sampleRate: Number(row.sample_rate),
    enabled: row.enabled,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export class MonitorStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async list(projectId: string, streamId?: string): Promise<Monitor[]> {
    if (!this.sql) {
      return (await readCollection<Monitor>(MONITORS_FILE))
        .filter(
          (monitor) =>
            monitor.projectId === projectId &&
            (!streamId || monitor.streamId === streamId),
        )
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    }

    const rows = streamId
      ? await this.sql<
          {
            id: string;
            project_id: string;
            stream_id: string;
            name: string;
            rubric_id: string | null;
            metric_pack_id: string | null;
            sample_rate: number;
            enabled: boolean;
            created_at: Date;
            updated_at: Date;
          }[]
        >`
          SELECT *
          FROM monitors
          WHERE project_id = ${projectId}
            AND stream_id = ${streamId}
          ORDER BY updated_at DESC
        `
      : await this.sql<
          {
            id: string;
            project_id: string;
            stream_id: string;
            name: string;
            rubric_id: string | null;
            metric_pack_id: string | null;
            sample_rate: number;
            enabled: boolean;
            created_at: Date;
            updated_at: Date;
          }[]
        >`
          SELECT *
          FROM monitors
          WHERE project_id = ${projectId}
          ORDER BY updated_at DESC
        `;

    return rows.map(rowToMonitor);
  }

  async findById(id: string): Promise<Monitor | null> {
    if (!this.sql) {
      const monitors = await readCollection<Monitor>(MONITORS_FILE);
      return monitors.find((monitor) => monitor.id === id) ?? null;
    }

    const [row] = await this.sql<
      {
        id: string;
        project_id: string;
        stream_id: string;
        name: string;
        rubric_id: string | null;
        metric_pack_id: string | null;
        sample_rate: number;
        enabled: boolean;
        created_at: Date;
        updated_at: Date;
      }[]
    >`
      SELECT *
      FROM monitors
      WHERE id = ${id}
      LIMIT 1
    `;
    return row ? rowToMonitor(row) : null;
  }

  async listEnabledForProject(projectId: string): Promise<Monitor[]> {
    const monitors = await this.list(projectId);
    return monitors.filter((monitor) => monitor.enabled);
  }

  async create(monitor: Monitor): Promise<Monitor> {
    if (!this.sql) {
      await updateCollection<Monitor>(MONITORS_FILE, (monitors) => [
        ...monitors,
        monitor,
      ]);
      return monitor;
    }

    await this.sql`
      INSERT INTO monitors (
        id,
        project_id,
        stream_id,
        name,
        rubric_id,
        metric_pack_id,
        sample_rate,
        enabled,
        created_at,
        updated_at
      ) VALUES (
        ${monitor.id},
        ${monitor.projectId},
        ${monitor.streamId},
        ${monitor.name},
        ${monitor.rubricId},
        ${monitor.metricPackId},
        ${monitor.sampleRate},
        ${monitor.enabled},
        ${monitor.createdAt},
        ${monitor.updatedAt}
      )
    `;
    return monitor;
  }

  async update(
    id: string,
    update: Partial<
      Pick<
        Monitor,
        | "name"
        | "rubricId"
        | "metricPackId"
        | "sampleRate"
        | "enabled"
        | "streamId"
      >
    >,
  ): Promise<Monitor | null> {
    if (!this.sql) {
      let updated: Monitor | null = null;
      await updateCollection<Monitor>(MONITORS_FILE, (monitors) =>
        monitors.map((monitor) => {
          if (monitor.id !== id) return monitor;
          updated = {
            ...monitor,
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

    const next: Monitor = {
      ...existing,
      ...update,
      updatedAt: new Date().toISOString(),
    };

    await this.sql`
      UPDATE monitors
      SET
        name = ${next.name},
        stream_id = ${next.streamId},
        rubric_id = ${next.rubricId},
        metric_pack_id = ${next.metricPackId},
        sample_rate = ${next.sampleRate},
        enabled = ${next.enabled},
        updated_at = ${next.updatedAt}
      WHERE id = ${id}
    `;
    return next;
  }

  async delete(id: string): Promise<boolean> {
    if (!this.sql) {
      let deleted = false;
      await updateCollection<Monitor>(MONITORS_FILE, (monitors) =>
        monitors.filter((monitor) => {
          if (monitor.id !== id) return true;
          deleted = true;
          return false;
        }),
      );
      return deleted;
    }

    const result = await this.sql`
      DELETE FROM monitors
      WHERE id = ${id}
    `;
    return result.count > 0;
  }
}
