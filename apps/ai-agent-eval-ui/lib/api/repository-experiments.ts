import { withAuthHeaders } from "@/lib/api/auth-headers";
import type {
  ExperimentWorkspaceData,
  RepositoryExperimentRun,
  RepositoryExperimentSummary,
} from "@/types/repository-experiments";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");

  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

async function fetchRepositoryJson<T>(path: string) {
  const response = await fetch(
    new URL(`/repositories${path}`, `${getApiBaseUrl()}/`),
    { cache: "no-store", headers: withAuthHeaders() },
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
): Promise<ExperimentWorkspaceData> {
  try {
    const [experimentResponse, runResponse] = await Promise.all([
      fetchRepositoryJson<{
        repository: { id: string; name: string };
        experiments: RepositoryExperimentSummary[];
      }>(`/${encodeURIComponent(repositoryId)}/experiments`),
      fetchRepositoryJson<{ runs: RepositoryExperimentRun[] }>(
        "/experiment-runs",
      ),
    ]);

    return {
      repository: experimentResponse.repository,
      experiments: experimentResponse.experiments,
      runs: runResponse.runs
        .filter((run) => run.repositoryId === repositoryId)
        .sort(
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
) {
  return fetchRepositoryJson<{
    experiment: {
      id: string;
      name: string;
      datasetName: string;
      metrics: string[];
      variants: Array<{ id: string; label: string; ref: string }>;
    };
  }>(`/${encodeURIComponent(repositoryId)}/experiments/${encodeURIComponent(experimentId)}`);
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
      headers: {
        ...withAuthHeaders(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    },
  );

  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Failed to start comparison (${response.status}): ${message}`);
  }

  return (await response.json()) as { run: RepositoryExperimentRun };
}
