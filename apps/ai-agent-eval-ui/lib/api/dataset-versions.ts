import { getApiBaseUrl, withAuthHeaders } from "@/lib/api/auth-headers";

export type DatasetVersionRecord = {
  id: string;
  datasetId: string;
  versionNumber: number;
  label: string;
  exampleCount: number;
  createdAt: string;
};

export type DatasetVersionsResponse = {
  datasetId: string;
  currentVersionId: string | null;
  versions: DatasetVersionRecord[];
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

async function fetchDatasetVersionsJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildApiUrl(path), {
    cache: "no-store",
    ...init,
    credentials: "include",
    headers: withAuthHeaders({
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Request failed (${response.status})`);
  }

  return (await response.json()) as T;
}

export async function fetchEvalDatasetVersions(
  datasetId: string,
  extraHeaders?: HeadersInit,
): Promise<DatasetVersionsResponse> {
  return fetchDatasetVersionsJson<DatasetVersionsResponse>(
    `/datasets/${encodeURIComponent(datasetId)}/versions`,
    { headers: extraHeaders },
  );
}

export async function setEvalDatasetCurrentVersion(
  datasetId: string,
  versionId: string,
): Promise<void> {
  await fetchDatasetVersionsJson(`/datasets/${encodeURIComponent(datasetId)}/current-version`, {
    method: "PATCH",
    body: JSON.stringify({ versionId }),
  });
}

export async function fetchConversationDatasetVersions(
  datasetId: string,
  extraHeaders?: HeadersInit,
): Promise<DatasetVersionsResponse> {
  return fetchDatasetVersionsJson<DatasetVersionsResponse>(
    `/conversations/datasets/${encodeURIComponent(datasetId)}/versions`,
    { headers: extraHeaders },
  );
}

export async function setConversationDatasetCurrentVersion(
  datasetId: string,
  versionId: string,
): Promise<void> {
  await fetchDatasetVersionsJson(
    `/conversations/datasets/${encodeURIComponent(datasetId)}/current-version`,
    {
      method: "PATCH",
      body: JSON.stringify({ versionId }),
    },
  );
}
