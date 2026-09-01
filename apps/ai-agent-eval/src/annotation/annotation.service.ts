import { v4 as uuidv4 } from "uuid";
import type { TraceRepository } from "../domain/ports/trace-repository.port";
import type { TraceId } from "../domain/trace";
import type { AnnotationStore } from "../infrastructure/persistence/annotation.store";
import { getEvalApiKeyFromEnv } from "../infrastructure/persistence/project-scope";
import {
  annotationRoleSchema,
  createAnnotationSchema,
  updateAnnotationSchema,
  type Annotation,
  type AnnotationConfig,
  type AnnotationRole,
  type CreateAnnotationInput,
  type ListAnnotationsFilter,
  type UpdateAnnotationInput,
} from "./annotation.model";

export type AnnotationActor = {
  userId: string;
  role: AnnotationRole;
  apiKey: string;
};

export class AnnotationNotFoundError extends Error {
  constructor(id: string) {
    super(`Annotation ${id} was not found`);
    this.name = "AnnotationNotFoundError";
  }
}

export class AnnotationPermissionError extends Error {
  constructor() {
    super("Only the creator, reviewers, or admins can modify this annotation");
    this.name = "AnnotationPermissionError";
  }
}

export class AnnotationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnnotationValidationError";
  }
}

export class TraceLinkError extends Error {
  constructor(traceId: string) {
    super(`Trace ${traceId} was not found`);
    this.name = "TraceLinkError";
  }
}

function canModify(annotation: Annotation, actor: AnnotationActor): boolean {
  return (
    annotation.created_by === actor.userId ||
    actor.role === "reviewer" ||
    actor.role === "admin"
  );
}

export class AnnotationService {
  constructor(
    private readonly store: AnnotationStore,
    private readonly traceRepository: TraceRepository,
  ) {}

  async getConfig(): Promise<AnnotationConfig> {
    return this.store.loadConfig();
  }

  async saveConfig(config: AnnotationConfig): Promise<AnnotationConfig> {
    return this.store.saveConfig(config);
  }

  async createAnnotation(
    input: CreateAnnotationInput,
    actor: AnnotationActor,
  ): Promise<Annotation> {
    const parsed = createAnnotationSchema.parse(input);
    await this.linkToTrace(parsed.trace_id, parsed.span_id, actor);
    await this.validateAnnotation(parsed);

    return this.store.create({
      id: uuidv4(),
      trace_id: parsed.trace_id,
      span_id: parsed.span_id,
      type: parsed.type,
      key: parsed.key,
      value: parsed.value,
      metadata: parsed.metadata,
      created_at: new Date().toISOString(),
      created_by: actor.userId,
    });
  }

  async updateAnnotation(
    id: string,
    input: UpdateAnnotationInput,
    actor: AnnotationActor,
  ): Promise<Annotation> {
    const existing = await this.store.findById(id);
    if (!existing || existing.deleted_at) throw new AnnotationNotFoundError(id);
    if (!canModify(existing, actor)) throw new AnnotationPermissionError();

    const parsed = updateAnnotationSchema.parse(input);
    const next: Annotation = {
      ...existing,
      ...parsed,
      updated_at: new Date().toISOString(),
    };
    await this.linkToTrace(next.trace_id, next.span_id, actor);
    await this.validateAnnotation(next);

    return this.store.update(next);
  }

  async deleteAnnotation(id: string, actor: AnnotationActor): Promise<Annotation> {
    const existing = await this.store.findById(id);
    if (!existing || existing.deleted_at) throw new AnnotationNotFoundError(id);
    if (!canModify(existing, actor)) throw new AnnotationPermissionError();

    return this.store.update({
      ...existing,
      updated_at: new Date().toISOString(),
      deleted_at: new Date().toISOString(),
    });
  }

  async getAnnotation(id: string): Promise<Annotation> {
    const annotation = await this.store.findById(id);
    if (!annotation || annotation.deleted_at) throw new AnnotationNotFoundError(id);
    return annotation;
  }

  async listAnnotations(
    filter: ListAnnotationsFilter = {},
  ): Promise<Annotation[]> {
    return this.store.list(filter);
  }

  async computeMetrics(filter: ListAnnotationsFilter = {}) {
    const annotations = await this.listAnnotations(filter);
    const correctness = annotations.filter(
      (annotation) => annotation.key === "correctness",
    );
    const correct = correctness.filter(
      (annotation) => annotation.value === "correct",
    ).length;

    return {
      totalAnnotations: annotations.length,
      correctnessAnnotations: correctness.length,
      correctAnnotations: correct,
      accuracy:
        correctness.length > 0 ? correct / correctness.length : null,
      byKey: annotations.reduce<Record<string, number>>((acc, annotation) => {
        acc[annotation.key] = (acc[annotation.key] ?? 0) + 1;
        return acc;
      }, {}),
    };
  }

  async validateAnnotation(
    input: Pick<Annotation, "key" | "type" | "value">,
  ): Promise<void> {
    const config = await this.store.loadConfig();
    const definition = config.annotation_types[input.key];

    if (!definition) {
      return;
    }

    if (definition.type !== input.type) {
      throw new AnnotationValidationError(
        `Annotation "${input.key}" must use type "${definition.type}"`,
      );
    }

    if (definition.type === "categorical") {
      if (
        typeof input.value !== "string" ||
        !definition.labels.includes(input.value)
      ) {
        throw new AnnotationValidationError(
          `Annotation "${input.key}" must be one of: ${definition.labels.join(", ")}`,
        );
      }
      return;
    }

    if (definition.type === "continuous") {
      const [min, max] = definition.range;
      if (
        typeof input.value !== "number" ||
        input.value < min ||
        input.value > max
      ) {
        throw new AnnotationValidationError(
          `Annotation "${input.key}" must be a number between ${min} and ${max}`,
        );
      }
      return;
    }

    if (typeof input.value !== "string") {
      throw new AnnotationValidationError(
        `Annotation "${input.key}" must be freeform text`,
      );
    }

    if (definition.maxLength && input.value.length > definition.maxLength) {
      throw new AnnotationValidationError(
        `Annotation "${input.key}" must be ${definition.maxLength} characters or fewer`,
      );
    }
  }

  async linkToTrace(
    traceId: string,
    spanId: string | undefined,
    actor: AnnotationActor,
  ): Promise<void> {
    const trace = await this.traceRepository.findById(
      traceId as TraceId,
      actor.apiKey,
    );
    if (!trace) throw new TraceLinkError(traceId);

    if (spanId && trace.id !== spanId && !trace.steps.some((step) => step.id === spanId)) {
      throw new AnnotationValidationError(
        `Span ${spanId} does not belong to trace ${traceId}`,
      );
    }
  }
}

export function createAnnotationActor(headers: {
  userId?: string | null;
  role?: string | null;
  apiKey?: string | null;
}): AnnotationActor {
  const role = annotationRoleSchema.safeParse(headers.role).success
    ? (headers.role as AnnotationRole)
    : "annotator";

  return {
    userId: headers.userId?.trim() || "local-user",
    role,
    apiKey: headers.apiKey?.trim() || getEvalApiKeyFromEnv() || "",
  };
}
