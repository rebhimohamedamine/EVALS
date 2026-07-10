import type {
  AnnotationQueue,
  AnnotationQueueItem,
} from "../../annotation/annotation-queue.model";
import { readCollection, updateCollection } from "./json-file-store";
import type postgres from "postgres";

const QUEUES_FILE = "annotation-queues.json";

type QueueRow = {
  id: string;
  project_id: string;
  name: string;
  description: string;
  created_at: Date;
  updated_at: Date;
};

type QueueItemRow = {
  queue_id: string;
  trace_id: string;
  span_id: string;
  status: AnnotationQueueItem["status"];
  assigned_at: Date;
  reviewed_at: Date | null;
  reviewed_by: string | null;
};

function rowToItem(row: QueueItemRow): AnnotationQueueItem {
  return {
    traceId: row.trace_id,
    spanId: row.span_id || undefined,
    status: row.status,
    assignedAt: row.assigned_at.toISOString(),
    reviewedAt: row.reviewed_at?.toISOString(),
    reviewedBy: row.reviewed_by ?? undefined,
  };
}

async function loadQueueItems(
  sql: postgres.Sql,
  queueId: string,
): Promise<AnnotationQueueItem[]> {
  const rows = await sql<QueueItemRow[]>`
    SELECT *
    FROM annotation_queue_items
    WHERE queue_id = ${queueId}
    ORDER BY assigned_at DESC
  `;
  return rows.map(rowToItem);
}

async function replaceQueueItems(
  sql: postgres.Sql,
  queueId: string,
  items: AnnotationQueueItem[],
): Promise<void> {
  await sql`DELETE FROM annotation_queue_items WHERE queue_id = ${queueId}`;
  for (const item of items) {
    await sql`
      INSERT INTO annotation_queue_items (
        queue_id, trace_id, span_id, status, assigned_at, reviewed_at, reviewed_by
      ) VALUES (
        ${queueId},
        ${item.traceId},
        ${item.spanId ?? ""},
        ${item.status},
        ${item.assignedAt},
        ${item.reviewedAt ?? null},
        ${item.reviewedBy ?? null}
      )
    `;
  }
}

function rowToQueue(row: QueueRow, items: AnnotationQueueItem[]): AnnotationQueue {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description || undefined,
    items,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export class AnnotationQueueStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async list(projectId: string): Promise<AnnotationQueue[]> {
    if (!this.sql) {
      return (await readCollection<AnnotationQueue>(QUEUES_FILE))
        .filter((queue) => queue.projectId === projectId)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    }

    const rows = await this.sql<QueueRow[]>`
      SELECT *
      FROM annotation_queues
      WHERE project_id = ${projectId}
      ORDER BY updated_at DESC
    `;
    const queues: AnnotationQueue[] = [];
    for (const row of rows) {
      const items = await loadQueueItems(this.sql, row.id);
      queues.push(rowToQueue(row, items));
    }
    return queues;
  }

  async findById(id: string): Promise<AnnotationQueue | null> {
    if (!this.sql) {
      const queues = await readCollection<AnnotationQueue>(QUEUES_FILE);
      return queues.find((queue) => queue.id === id) ?? null;
    }

    const [row] = await this.sql<QueueRow[]>`
      SELECT * FROM annotation_queues WHERE id = ${id} LIMIT 1
    `;
    if (!row) return null;
    const items = await loadQueueItems(this.sql, row.id);
    return rowToQueue(row, items);
  }

  async create(queue: AnnotationQueue): Promise<AnnotationQueue> {
    if (!this.sql) {
      await updateCollection<AnnotationQueue>(QUEUES_FILE, (queues) => [
        ...queues,
        queue,
      ]);
      return queue;
    }

    await this.sql`
      INSERT INTO annotation_queues (id, project_id, name, description, created_at, updated_at)
      VALUES (
        ${queue.id},
        ${queue.projectId},
        ${queue.name},
        ${queue.description ?? ""},
        ${queue.createdAt},
        ${queue.updatedAt}
      )
    `;
    if (queue.items.length > 0) {
      await replaceQueueItems(this.sql, queue.id, queue.items);
    }
    return queue;
  }

  async update(queue: AnnotationQueue): Promise<AnnotationQueue> {
    if (!this.sql) {
      await updateCollection<AnnotationQueue>(QUEUES_FILE, (queues) =>
        queues.map((row) => (row.id === queue.id ? queue : row)),
      );
      return queue;
    }

    await this.sql`
      UPDATE annotation_queues
      SET
        name = ${queue.name},
        description = ${queue.description ?? ""},
        updated_at = ${queue.updatedAt}
      WHERE id = ${queue.id}
    `;
    await replaceQueueItems(this.sql, queue.id, queue.items);
    return queue;
  }

  async delete(id: string): Promise<boolean> {
    if (!this.sql) {
      let deleted = false;
      await updateCollection<AnnotationQueue>(QUEUES_FILE, (queues) =>
        queues.filter((queue) => {
          if (queue.id !== id) return true;
          deleted = true;
          return false;
        }),
      );
      return deleted;
    }

    const result = await this.sql`
      DELETE FROM annotation_queues WHERE id = ${id}
    `;
    return result.count > 0;
  }
}

/** @deprecated Use AnnotationQueueStore */
export const JsonFileAnnotationQueueStore = AnnotationQueueStore;
