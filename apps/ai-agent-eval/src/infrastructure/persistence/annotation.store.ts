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

const ANNOTATIONS_FILE = "annotations.json";
const CONFIG_FILE = "annotation-config.json";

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

export class JsonFileAnnotationStore {
  async create(annotation: Annotation): Promise<Annotation> {
    const all = await this.loadAll();
    all.push(annotation);
    await writeCollection(ANNOTATIONS_FILE, all);
    return annotation;
  }

  async update(annotation: Annotation): Promise<Annotation> {
    const all = await this.loadAll();
    const index = all.findIndex((item) => item.id === annotation.id);
    if (index < 0) {
      throw new Error(`Annotation ${annotation.id} was not found`);
    }
    all[index] = annotation;
    await writeCollection(ANNOTATIONS_FILE, all);
    return annotation;
  }

  async findById(id: string): Promise<Annotation | null> {
    const all = await this.loadAll();
    return all.find((annotation) => annotation.id === id) ?? null;
  }

  async list(filter: ListAnnotationsFilter = {}): Promise<Annotation[]> {
    const all = await this.loadAll();
    return all
      .filter((annotation) => matchesFilter(annotation, filter))
      .sort((left, right) => right.created_at.localeCompare(left.created_at));
  }

  async loadConfig(): Promise<AnnotationConfig> {
    const rows = await readCollection<AnnotationConfig>(CONFIG_FILE);
    const raw = rows[0] ?? DEFAULT_ANNOTATION_CONFIG;
    const parsed = annotationConfigSchema.safeParse(raw);
    return parsed.success ? parsed.data : DEFAULT_ANNOTATION_CONFIG;
  }

  async saveConfig(config: AnnotationConfig): Promise<AnnotationConfig> {
    const parsed = annotationConfigSchema.parse(config);
    await writeCollection(CONFIG_FILE, [parsed]);
    return parsed;
  }

  private async loadAll(): Promise<Annotation[]> {
    return readCollection<Annotation>(ANNOTATIONS_FILE);
  }
}
