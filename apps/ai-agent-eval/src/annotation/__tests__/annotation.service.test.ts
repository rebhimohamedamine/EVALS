import { beforeEach, describe, expect, it } from "vitest";
import type { StepId, Trace, TraceId } from "../../domain/trace";
import type {
  ListTracesFilter,
  TraceRepository,
} from "../../domain/ports/trace-repository.port";
import { AnnotationService } from "../annotation.service";
import { AnnotationStore } from "../../infrastructure/persistence/annotation.store";
import {
  DEFAULT_ANNOTATION_CONFIG,
  type Annotation,
  type AnnotationConfig,
  type ListAnnotationsFilter,
} from "../annotation.model";

class MemoryAnnotationStore extends AnnotationStore {
  private annotations: Annotation[] = [];
  private config: AnnotationConfig = DEFAULT_ANNOTATION_CONFIG;

  constructor() {
    super(undefined as never);
  }

  override async create(annotation: Annotation) {
    this.annotations.push(annotation);
    return annotation;
  }

  override async update(annotation: Annotation) {
    const index = this.annotations.findIndex((item) => item.id === annotation.id);
    this.annotations[index] = annotation;
    return annotation;
  }

  override async findById(id: string) {
    return this.annotations.find((annotation) => annotation.id === id) ?? null;
  }

  override async list(filter: ListAnnotationsFilter = {}) {
    return this.annotations.filter((annotation) => {
      if (!filter.include_deleted && annotation.deleted_at) return false;
      if (filter.trace_id && annotation.trace_id !== filter.trace_id) return false;
      return true;
    });
  }

  override async loadConfig() {
    return this.config;
  }

  override async saveConfig(config: AnnotationConfig) {
    this.config = config;
    return config;
  }
}

class MemoryTraceRepository implements TraceRepository {
  trace: Trace = {
    id: "trace-1" as TraceId,
    projectId: "project-1",
    conversationId: "session-1",
    agentVersion: "v1",
    modelName: "test-model",
    input: "hello",
    output: "world",
    steps: [
      {
        id: "span-1" as StepId,
        traceId: "trace-1" as TraceId,
        parentId: null,
        sequence: 0,
        type: "tool_call",
        name: "search",
        input: {},
        output: {},
        error: null,
        latencyMs: 10,
        tokenUsage: null,
        metadata: {},
        artifacts: [],
        startedAt: new Date(),
        endedAt: new Date(),
      },
    ],
    status: "completed",
    error: null,
    totalLatencyMs: 10,
    totalTokenUsage: {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    },
    metadata: {},
    startedAt: new Date(),
    endedAt: new Date(),
    apiKey: "eval-test-key",
  };

  async save(): Promise<void> {}

  async findById(
    id: TraceId,
    apiKey: string,
    options?: { projectScoped?: boolean },
  ): Promise<Trace | null> {
    if (id !== this.trace.id) return null;
    if (!options?.projectScoped && apiKey !== this.trace.apiKey) return null;
    return this.trace;
  }

  async list(_apiKey: string, _filter?: ListTracesFilter): Promise<Trace[]> {
    return [this.trace];
  }
}

describe("AnnotationService", () => {
  let service: AnnotationService;

  beforeEach(() => {
    service = new AnnotationService(
      new MemoryAnnotationStore(),
      new MemoryTraceRepository(),
    );
  });

  it("creates a trace-level categorical annotation", async () => {
    const annotation = await service.createAnnotation(
      {
        trace_id: "trace-1",
        key: "correctness",
        type: "categorical",
        value: "correct",
      },
      { userId: "reviewer-1", role: "annotator", apiKey: "eval-test-key" },
    );

    expect(annotation.trace_id).toBe("trace-1");
    expect(annotation.created_by).toBe("reviewer-1");
  });

  it("rejects categorical values outside configured labels", async () => {
    await expect(
      service.createAnnotation(
        {
          trace_id: "trace-1",
          key: "correctness",
          type: "categorical",
          value: "maybe",
        },
        { userId: "reviewer-1", role: "annotator", apiKey: "eval-test-key" },
      ),
    ).rejects.toThrow(/must be one of/);
  });

  it("allows admins to update annotations created by another user", async () => {
    const annotation = await service.createAnnotation(
      {
        trace_id: "trace-1",
        span_id: "span-1",
        key: "confidence",
        type: "continuous",
        value: 0.5,
      },
      { userId: "reviewer-1", role: "annotator", apiKey: "eval-test-key" },
    );

    const updated = await service.updateAnnotation(
      annotation.id,
      { value: 0.9 },
      { userId: "admin-1", role: "admin", apiKey: "eval-test-key" },
    );

    expect(updated.value).toBe(0.9);
  });

  it("soft deletes annotations", async () => {
    const annotation = await service.createAnnotation(
      {
        trace_id: "trace-1",
        key: "note",
        type: "freeform",
        value: "needs review",
      },
      { userId: "reviewer-1", role: "annotator", apiKey: "eval-test-key" },
    );

    await service.deleteAnnotation(annotation.id, {
      userId: "reviewer-1",
      role: "annotator",
      apiKey: "eval-test-key",
    });

    expect(await service.listAnnotations({ trace_id: "trace-1" })).toHaveLength(0);
    expect(
      await service.listAnnotations({ trace_id: "trace-1", include_deleted: true }),
    ).toHaveLength(1);
  });
});
