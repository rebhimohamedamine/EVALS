export type AnnotationFieldType = "thumbs" | "stars" | "numeric" | "categories" | "text";

export type RuntimeAnnotationType = "categorical" | "continuous" | "freeform";

export type RuntimeAnnotationSource = "human" | "llm" | "heuristic";

export type RuntimeAnnotation = {
  id: string;
  trace_id: string;
  span_id?: string;
  type: RuntimeAnnotationType;
  key: string;
  value: string | number;
  metadata?: {
    confidence?: number;
    source?: RuntimeAnnotationSource;
    tags?: string[];
  };
  created_at: string;
  updated_at?: string;
  deleted_at?: string;
  created_by: string;
};

export type AnnotationDefinition =
  | {
      type: "categorical";
      labels: string[];
    }
  | {
      type: "continuous";
      range: [number, number];
    }
  | {
      type: "freeform";
      maxLength?: number;
    };

export type RuntimeAnnotationConfig = {
  version?: string;
  annotation_types: Record<string, AnnotationDefinition>;
};

export type CreateRuntimeAnnotationInput = {
  trace_id: string;
  span_id?: string;
  type: RuntimeAnnotationType;
  key: string;
  value: string | number;
  metadata?: RuntimeAnnotation["metadata"];
};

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
