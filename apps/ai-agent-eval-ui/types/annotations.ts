export type AnnotationFieldType = "thumbs" | "stars" | "numeric" | "categories" | "text";

export type AnnotationTarget =
  | "session"
  | "trace"
  | "span"
  | "evaluation-run"
  | "benchmark-case";

export type AnnotationFieldSchema = {
  id: string;
  name: string;
  type: AnnotationFieldType;
  criteria: string;
  showRationale: boolean;
  numericRangeLabel?: string;
  categories?: string[];
  appliesTo: AnnotationTarget[];
  createdAt: string;
  updatedAt: string;
};
