import type {
  Annotation,
  AnnotationConfig,
  ListAnnotationsFilter,
} from "../../annotation/annotation.model";
import {
  annotationConfigSchema,
  DEFAULT_ANNOTATION_CONFIG,
} from "../../annotation/annotation.model";
import { readCollection, writeCollection } from "./json-file-store";
import { toJsonValue } from "./postgres-helpers";
import type postgres from "postgres";

const ANNOTATIONS_FILE = "annotations.json";
const CONFIG_FILE = "annotation-config.json";
const DEFAULT_CONFIG_PROJECT_ID = "default";

function matchesFilter(
  annotation: Annotation,
  filter: ListAnnotationsFilter,
): boolean {
  if (!filter.include_deleted && annotation.deleted_at) return false;
  if (filter.trace_id && annotation.trace_id !== filter.trace_id) return false;
  if (filter.span_id && annotation.span_id !== filter.span_id) return false;
  if (filter.type && annotation.type !== filter.type) return false;
  if (filter.key && annotation.key !== filter.key) return false;
  if (filter.created_by && annotation.created_by !== filter.created_by)
    return false;
  if (
    filter.value !== undefined &&
    String(annotation.value) !== String(filter.value)
  )
    return false;
  return true;
}

type AnnotationRow = {
  id: string;
  trace_id: string;
  span_id: string | null;
  type: Annotation["type"];
  key: string;
  value: unknown;
  metadata: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date | null;
  deleted_at: Date | null;
  created_by: string;
};

function rowToAnnotation(row: AnnotationRow): Annotation {
  return {
    id: row.id,
    trace_id: row.trace_id,
    span_id: row.span_id ?? undefined,
    type: row.type,
    key: row.key,
    value: row.value as Annotation["value"],
    metadata: (row.metadata ?? undefined) as Annotation["metadata"],
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at?.toISOString(),
    deleted_at: row.deleted_at?.toISOString(),
    created_by: row.created_by,
  };
}

export class AnnotationStore {
  constructor(private readonly sql?: postgres.Sql) {}

  async create(annotation: Annotation): Promise<Annotation> {
    if (!this.sql) {
      const all = await readCollection<Annotation>(ANNOTATIONS_FILE);
      all.push(annotation);
      await writeCollection(ANNOTATIONS_FILE, all);
      return annotation;
    }

    await this.sql`
      INSERT INTO annotations (
        id, trace_id, span_id, type, key, value, metadata,
        created_at, updated_at, deleted_at, created_by
      ) VALUES (
        ${annotation.id},
        ${annotation.trace_id},
        ${annotation.span_id ?? null},
        ${annotation.type},
        ${annotation.key},
        ${this.sql.json(toJsonValue(annotation.value))},
        ${this.sql.json(toJsonValue(annotation.metadata ?? {}))},
        ${annotation.created_at},
        ${annotation.updated_at ?? null},
        ${annotation.deleted_at ?? null},
        ${annotation.created_by}
      )
    `;
    return annotation;
  }

  async update(annotation: Annotation): Promise<Annotation> {
    if (!this.sql) {
      const all = await readCollection<Annotation>(ANNOTATIONS_FILE);
      const index = all.findIndex((item) => item.id === annotation.id);
      if (index < 0) {
        throw new Error(`Annotation ${annotation.id} was not found`);
      }
      all[index] = annotation;
      await writeCollection(ANNOTATIONS_FILE, all);
      return annotation;
    }

    const result = await this.sql`
      UPDATE annotations
      SET
        trace_id = ${annotation.trace_id},
        span_id = ${annotation.span_id ?? null},
        type = ${annotation.type},
        key = ${annotation.key},
        value = ${this.sql.json(toJsonValue(annotation.value))},
        metadata = ${this.sql.json(toJsonValue(annotation.metadata ?? {}))},
        updated_at = ${annotation.updated_at ?? new Date().toISOString()},
        deleted_at = ${annotation.deleted_at ?? null},
        created_by = ${annotation.created_by}
      WHERE id = ${annotation.id}
    `;
    if (result.count === 0) {
      throw new Error(`Annotation ${annotation.id} was not found`);
    }
    return annotation;
  }

  async findById(id: string): Promise<Annotation | null> {
    if (!this.sql) {
      const all = await readCollection<Annotation>(ANNOTATIONS_FILE);
      return all.find((annotation) => annotation.id === id) ?? null;
    }

    const [row] = await this.sql<AnnotationRow[]>`
      SELECT * FROM annotations WHERE id = ${id} LIMIT 1
    `;
    return row ? rowToAnnotation(row) : null;
  }

  async list(filter: ListAnnotationsFilter = {}): Promise<Annotation[]> {
    if (!this.sql) {
      const all = await readCollection<Annotation>(ANNOTATIONS_FILE);
      return all
        .filter((annotation) => matchesFilter(annotation, filter))
        .sort((left, right) => right.created_at.localeCompare(left.created_at));
    }

    const rows = filter.trace_id
      ? await this.sql<AnnotationRow[]>`
          SELECT *
          FROM annotations
          WHERE trace_id = ${filter.trace_id}
          ORDER BY created_at DESC
        `
      : await this.sql<AnnotationRow[]>`
          SELECT *
          FROM annotations
          ORDER BY created_at DESC
        `;

    return rows
      .map(rowToAnnotation)
      .filter((annotation) => matchesFilter(annotation, filter));
  }

  async loadConfig(projectId = DEFAULT_CONFIG_PROJECT_ID): Promise<AnnotationConfig> {
    if (!this.sql) {
      const rows = await readCollection<AnnotationConfig>(CONFIG_FILE);
      const raw = rows[0] ?? DEFAULT_ANNOTATION_CONFIG;
      const parsed = annotationConfigSchema.safeParse(raw);
      return parsed.success ? parsed.data : DEFAULT_ANNOTATION_CONFIG;
    }

    const [row] = await this.sql<
      { version: string | null; annotation_types: AnnotationConfig["annotation_types"] }[]
    >`
      SELECT version, annotation_types
      FROM annotation_config
      WHERE project_id = ${projectId}
      LIMIT 1
    `;
    if (!row) return DEFAULT_ANNOTATION_CONFIG;
    const parsed = annotationConfigSchema.safeParse({
      version: row.version ?? undefined,
      annotation_types: row.annotation_types,
    });
    return parsed.success ? parsed.data : DEFAULT_ANNOTATION_CONFIG;
  }

  async saveConfig(
    config: AnnotationConfig,
    projectId = DEFAULT_CONFIG_PROJECT_ID,
  ): Promise<AnnotationConfig> {
    const parsed = annotationConfigSchema.parse(config);
    if (!this.sql) {
      await writeCollection(CONFIG_FILE, [parsed]);
      return parsed;
    }

    await this.sql`
      INSERT INTO annotation_config (project_id, version, annotation_types, updated_at)
      VALUES (
        ${projectId},
        ${parsed.version ?? null},
        ${this.sql.json(toJsonValue(parsed.annotation_types))},
        NOW()
      )
      ON CONFLICT (project_id) DO UPDATE SET
        version = EXCLUDED.version,
        annotation_types = EXCLUDED.annotation_types,
        updated_at = EXCLUDED.updated_at
    `;
    return parsed;
  }
}

/** @deprecated Use AnnotationStore */
export const JsonFileAnnotationStore = AnnotationStore;
