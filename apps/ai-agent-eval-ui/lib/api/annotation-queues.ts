import { getApiBaseUrl, withAuthHeaders } from "@/lib/api/auth-headers";

export type AnnotationQueueItem = {
  traceId: string;
  spanId?: string;
  status: "pending" | "reviewed";
  assignedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
};

export type AnnotationQueue = {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  items: AnnotationQueueItem[];
  createdAt: string;
  updatedAt: string;
};


function buildApiUrl(path: string, query?: Record<string, string | undefined>) {
  const url = new URL(path, `${getApiBaseUrl()}/`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

export async function fetchAnnotationQueues(
  projectId: string,
): Promise<AnnotationQueue[]> {
  const response = await fetch(
    buildApiUrl("/annotations/queues", { projectId }),
    {
      cache: "no-store",
      credentials: "include",
      headers: withAuthHeaders(),
    },
  );
  if (!response.ok) {
    throw new Error(`Failed to load annotation queues (${response.status})`);
  }
  const payload = (await response.json()) as { queues: AnnotationQueue[] };
  return payload.queues;
}

export async function createAnnotationQueue(params: {
  projectId: string;
  name: string;
  description?: string;
}): Promise<AnnotationQueue> {
  const response = await fetch(buildApiUrl("/annotations/queues"), {
    method: "POST",
    credentials: "include",
    headers: withAuthHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(params),
  });
  if (!response.ok) {
    throw new Error(`Failed to create annotation queue (${response.status})`);
  }
  const payload = (await response.json()) as { queue: AnnotationQueue };
  return payload.queue;
}
