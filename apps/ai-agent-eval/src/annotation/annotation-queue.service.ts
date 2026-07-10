import { v4 as uuidv4 } from "uuid";
import type { AnnotationQueueStore } from "../infrastructure/persistence/annotation-queue.store";
import {
  type AnnotationQueue,
  type AnnotationQueueItem,
  assignTracesSchema,
  createAnnotationQueueSchema,
  reviewQueueItemSchema,
} from "./annotation-queue.model";

export class AnnotationQueueNotFoundError extends Error {
  constructor(id: string) {
    super(`Annotation queue ${id} was not found`);
    this.name = "AnnotationQueueNotFoundError";
  }
}

export class AnnotationQueueService {
  constructor(private readonly store: AnnotationQueueStore) {}

  async listQueues(projectId: string): Promise<AnnotationQueue[]> {
    return this.store.list(projectId);
  }

  async getQueue(id: string): Promise<AnnotationQueue> {
    const queue = await this.store.findById(id);
    if (!queue) throw new AnnotationQueueNotFoundError(id);
    return queue;
  }

  async createQueue(input: unknown): Promise<AnnotationQueue> {
    const parsed = createAnnotationQueueSchema.parse(input);
    const now = new Date().toISOString();
    const queue: AnnotationQueue = {
      id: uuidv4(),
      projectId: parsed.projectId,
      name: parsed.name,
      description: parsed.description,
      items: [],
      createdAt: now,
      updatedAt: now,
    };
    return this.store.create(queue);
  }

  async assignTraces(queueId: string, input: unknown): Promise<AnnotationQueue> {
    const parsed = assignTracesSchema.parse(input);
    const queue = await this.getQueue(queueId);
    const now = new Date().toISOString();
    const byTraceId = new Map(queue.items.map((item) => [item.traceId, item]));

    for (const traceId of parsed.traceIds) {
      byTraceId.set(traceId, {
        traceId,
        spanId: parsed.spanId,
        status: "pending",
        assignedAt: now,
      });
    }

    return this.store.update({
      ...queue,
      items: Array.from(byTraceId.values()),
      updatedAt: now,
    });
  }

  async reviewTrace(
    queueId: string,
    input: unknown,
  ): Promise<AnnotationQueue> {
    const parsed = reviewQueueItemSchema.parse(input);
    const queue = await this.getQueue(queueId);
    const now = new Date().toISOString();
    const items: AnnotationQueueItem[] = queue.items.map((item) =>
      item.traceId === parsed.traceId
        ? {
            ...item,
            status: "reviewed",
            reviewedAt: now,
            reviewedBy: parsed.reviewedBy,
          }
        : item,
    );

    return this.store.update({
      ...queue,
      items,
      updatedAt: now,
    });
  }

  async deleteQueue(id: string): Promise<boolean> {
    return this.store.delete(id);
  }
}
