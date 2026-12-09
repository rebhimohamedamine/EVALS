import {
  getApiBaseUrl,
  withAuthHeaders,
  withForwardedSessionHeaders,
} from "@/lib/api/auth-headers";
import type {
  ExperimentWorkspaceData,
  RepositoryExperimentRun,
  RepositoryExperimentSummary,
} from "@/types/repository-experiments";

async function fetchRepositoryJson<T>(
  path: string,
  extraHeaders?: HeadersInit,
) {
  const response = await fetch(
    new URL(`/repositories${path}`, `${getApiBaseUrl()}/`),
    {
      cache: "no-store",
      credentials: "include",
      headers: extraHeaders
        ? withForwardedSessionHeaders(extraHeaders)
        : withAuthHeaders(),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Repository experiments request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

export async function fetchExperimentWorkspace(
  repositoryId: string,
  extraHeaders?: HeadersInit,
): Promise<ExperimentWorkspaceData> {
  try {
    const [experimentResponse, runResponse] = await Promise.all([
      fetchRepositoryJson<{
        repository: { id: string; name: string };
        experiments: RepositoryExperimentSummary[];
      }>(`/${encodeURIComponent(repositoryId)}/experiments`, extraHeaders),
      fetchRepositoryJson<{ runs: RepositoryExperimentRun[] }>(
        `/experiment-runs?repositoryId=${encodeURIComponent(repositoryId)}&limit=100`,
        extraHeaders,
      ),
    ]);

    return {
      repository: experimentResponse.repository,
      experiments: experimentResponse.experiments,
      runs: runResponse.runs.sort(
        (left, right) =>
          new Date(right.createdAt).getTime() -
          new Date(left.createdAt).getTime(),
      ),
      error: null,
    };
  } catch (error) {
    return {
      repository: null,
      experiments: [],
      runs: [],
      error:
        error instanceof Error
          ? error.message
          : "Unable to load repository experiments.",
    };
  }
}

export async function fetchRepositoryExperimentDetail(
  repositoryId: string,
  experimentId: string,
  extraHeaders?: HeadersInit,
) {
  return fetchRepositoryJson<{
    experiment: {
      id: string;
      name: string;
      datasetName: string;
      metrics: string[];
      variants: Array<{ id: string; label: string; ref: string }>;
    };
  }>(
    `/${encodeURIComponent(repositoryId)}/experiments/${encodeURIComponent(experimentId)}`,
    extraHeaders,
  );
}

export async function startExperimentRun(
  repositoryId: string,
  experimentId: string,
  input: { before?: string; after?: string; model?: string },
) {
  const response = await fetch(
    new URL(
      `/repositories/${encodeURIComponent(repositoryId)}/experiments/${encodeURIComponent(experimentId)}/runs`,
      `${getApiBaseUrl()}/`,
    ),
    {
      method: "POST",
      credentials: "include",
      headers: {
        ...withAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Failed to start comparison (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as { run: RepositoryExperimentRun };
}
