import {
  ConversationDataset,
  ConversationExample,
  DatasetExample,
  EvalDataset,
} from "@/types/evaluation";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

type UnknownRecord = Record<string, unknown>;

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  const rawBase =
    configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL;
  const trimmed = rawBase.replace(/\/+$/, "");

  return trimmed.endsWith("/dashboard")
    ? trimmed.slice(0, -"/dashboard".length)
    : trimmed;
}

function buildEvaluationApiUrl(
  path: string,
  query?: Record<string, string | number | undefined>,
) {
  const url = new URL(`/evaluation${path}`, `${getApiBaseUrl()}/`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) {
        continue;
      }

      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

async function fetchEvaluationJson<T>(
  path: string,
  query?: Record<string, string | number | undefined>,
) {
  const response = await fetch(buildEvaluationApiUrl(path, query), {
    cache: "no-store",
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(
      `Evaluation API request failed (${response.status}): ${message}`,
    );
  }

  return (await response.json()) as T;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMetadata(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function normalizeDatasetExample(value: unknown): DatasetExample | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = typeof value.id === "string" ? value.id : "";
  const datasetId = typeof value.datasetId === "string" ? value.datasetId : "";
  const input = typeof value.input === "string" ? value.input : "";
  const goldenOutput =
    typeof value.goldenOutput === "string"
      ? value.goldenOutput
      : typeof value.groundTruth === "string"
        ? value.groundTruth
        : "";
  const context = typeof value.context === "string" ? value.context : null;
  const createdAt = typeof value.createdAt === "string" ? value.createdAt : "";
  const versionId =
    typeof value.versionId === "string" ? value.versionId : null;

  return {
    id,
    datasetId,
    versionId,
    input,
    output: value.output ?? null,
    goldenOutput,
    groundTruth:
      typeof value.groundTruth === "string"
        ? value.groundTruth
        : typeof value.goldenOutput === "string"
          ? value.goldenOutput
          : "",
    context,
    metadata: normalizeMetadata(value.metadata),
    createdAt,
  };
}

function normalizeConversationExample(
  value: unknown,
): ConversationExample | null {
  if (!isRecord(value) || !Array.isArray(value.turns)) {
    return null;
  }

  return {
    id: typeof value.id === "string" ? value.id : "",
    datasetId: typeof value.datasetId === "string" ? value.datasetId : "",
    versionId: typeof value.versionId === "string" ? value.versionId : null,
    turns: value.turns
      .map((turn): ConversationExample["turns"][number] | null => {
        if (!isRecord(turn)) {
          return null;
        }

        const input =
          typeof turn.input === "string"
            ? turn.input
            : typeof turn.userMessage === "string"
              ? turn.userMessage
              : "";
        const groundTruth =
          typeof turn.groundTruth === "string"
            ? turn.groundTruth
            : typeof turn.goldenResponse === "string"
              ? turn.goldenResponse
              : "";

        return {
          input,
          groundTruth,
          output: turn.output ?? null,
          metadata: normalizeMetadata(turn.metadata),
        };
      })
      .filter(
        (turn): turn is ConversationExample["turns"][number] => turn !== null,
      ),
    metadata: normalizeMetadata(value.metadata),
    createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
  };
}

export function isBirdBenchmarkDataset(dataset: EvalDataset) {
  return /bird/i.test(dataset.name) || /bird/i.test(dataset.description);
}

export async function fetchEvalDatasets(projectId?: string) {
  const data = await fetchEvaluationJson<{ datasets: EvalDataset[] }>(
    "/datasets",
    {
      projectId,
    },
  );

  return data.datasets;
}

export async function fetchEvalDatasetWithExamples(id: string) {
  const data = await fetchEvaluationJson<{
    dataset: EvalDataset;
    examples: unknown[];
  }>(`/datasets/${encodeURIComponent(id)}`);

  return {
    dataset: data.dataset,
    examples: data.examples
      .map((example) => normalizeDatasetExample(example))
      .filter((example): example is DatasetExample => example !== null),
  };
}

export async function fetchConversationDatasets(projectId?: string) {
  const data = await fetchEvaluationJson<{ datasets: ConversationDataset[] }>(
    "/conversations/datasets",
    {
      projectId,
    },
  );

  return data.datasets;
}

export async function fetchConversationDatasetWithExamples(id: string) {
  const data = await fetchEvaluationJson<{
    dataset: ConversationDataset;
    examples: unknown[];
  }>(`/conversations/datasets/${encodeURIComponent(id)}`);

  return {
    dataset: data.dataset,
    examples: data.examples
      .map((example) => normalizeConversationExample(example))
      .filter((example): example is ConversationExample => example !== null),
  };
}
