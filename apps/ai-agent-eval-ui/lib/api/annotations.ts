import { withAuthHeaders } from "@/lib/api/auth-headers";
import {
  CreateRuntimeAnnotationInput,
  RuntimeAnnotation,
  RuntimeAnnotationConfig,
  RuntimeAnnotationType,
} from "@/types/annotations";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

type ListAnnotationsResponse = {
  annotations: RuntimeAnnotation[];
};

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  return (configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL).replace(/\/+$/, "");
}

function buildApiUrl(path: string, query?: Record<string, string | number | undefined>) {
  const url = new URL(path, `${getApiBaseUrl()}/`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && String(value).length > 0) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

async function fetchAnnotationJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildApiUrl(path), {
    cache: "no-store",
    ...init,
    headers: withAuthHeaders({
      "content-type": "application/json",
      "x-user-id": "local-user",
      "x-user-role": "annotator",
      ...(init?.headers ?? {}),
    }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Annotation API request failed (${response.status}): ${message}`);
  }

  return (await response.json()) as T;
}

export async function fetchAnnotationConfig(): Promise<RuntimeAnnotationConfig> {
  return fetchAnnotationJson<RuntimeAnnotationConfig>("/annotations/config");
}

export async function fetchAnnotations(params: {
  traceId: string;
  spanId?: string;
  type?: RuntimeAnnotationType;
  key?: string;
  user?: string;
}): Promise<RuntimeAnnotation[]> {
  const data = await fetchAnnotationJson<ListAnnotationsResponse>(
    buildApiUrl("/annotations", {
      trace_id: params.traceId,
      span_id: params.spanId,
      type: params.type,
      key: params.key,
      created_by: params.user,
    }),
  );
  return data.annotations;
}

export async function createAnnotation(input: CreateRuntimeAnnotationInput): Promise<RuntimeAnnotation> {
  return fetchAnnotationJson<RuntimeAnnotation>("/annotations", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function updateAnnotation(
  id: string,
  input: Partial<Omit<CreateRuntimeAnnotationInput, "trace_id">>,
): Promise<RuntimeAnnotation> {
  return fetchAnnotationJson<RuntimeAnnotation>(`/annotations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function deleteAnnotation(id: string): Promise<RuntimeAnnotation> {
  return fetchAnnotationJson<RuntimeAnnotation>(`/annotations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
