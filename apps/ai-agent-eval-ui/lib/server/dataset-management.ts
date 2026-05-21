import {
  fetchConversationDatasetWithExamples,
  fetchConversationDatasets,
  fetchEvalBenchmarks,
  fetchEvalDatasetWithExamples,
  fetchEvalDatasets,
  isBenchmarkDataset,
  isBirdBenchmarkDataset,
} from "@/lib/api/evaluation";
import { DatasetManagerRow } from "@/components/datasets/DatasetsManagementTable";

function formatProjectName(projectId: string) {
  const normalized = projectId.trim();
  if (!normalized || normalized === "default") {
    return "Workspace";
  }

  return normalized
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function buildCreatedBy(projectId: string) {
  const projectLabel = formatProjectName(projectId);
  const emailId = projectId && projectId !== "default" ? projectId : "workspace";

  return {
    name: projectLabel,
    email: `${emailId}@local`,
  };
}

function sortByUpdatedAt<T extends { updatedAt: string }>(rows: T[]) {
  return [...rows].sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
}

function normalizeBenchmarkId(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, "-");
}

function parseRowCount(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }

  return null;
}

function inferBenchmarkId(dataset: { name: string; sourceMetadata?: Record<string, unknown> }) {
  const rawId = dataset.sourceMetadata?.["benchmarkId"];
  if (typeof rawId === "string") {
    return normalizeBenchmarkId(rawId);
  }

  const name = normalizeBenchmarkId(dataset.name);
  if (name.includes("wikisql")) return "wikisql";
  if (name.includes("spider2")) return "spider2";
  if (name.includes("spider")) return "spider";
  if (name.includes("bird")) return "bird";
  return null;
}

export async function buildSingleTurnDatasetRows() {
  const datasets = (await fetchEvalDatasets()).filter((dataset) => !isBenchmarkDataset(dataset));
  const sorted = sortByUpdatedAt(datasets);
  const details = await Promise.all(
    sorted.map(async (dataset) => {
      const detail = await fetchEvalDatasetWithExamples(dataset.id);

      return {
        dataset,
        rowCount: detail.examples.length,
      };
    }),
  );

  return details.map<DatasetManagerRow>(({ dataset, rowCount }) => ({
    id: dataset.id,
    name: dataset.name,
    projectCount: dataset.projectId ? 1 : 0,
    rowCount,
    createdBy: buildCreatedBy(dataset.projectId),
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
    href: `/dashboard/datasets/single-turn/${dataset.id}`,
  }));
}

export async function buildMultiTurnDatasetRows() {
  const datasets = await fetchConversationDatasets();
  const sorted = sortByUpdatedAt(datasets);
  const details = await Promise.all(
    sorted.map(async (dataset) => {
      const detail = await fetchConversationDatasetWithExamples(dataset.id);

      return {
        dataset,
        rowCount: detail.examples.length,
      };
    }),
  );

  return details.map<DatasetManagerRow>(({ dataset, rowCount }) => ({
    id: dataset.id,
    name: dataset.name,
    projectCount: dataset.projectId ? 1 : 0,
    rowCount,
    createdBy: buildCreatedBy(dataset.projectId),
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
    href: `/dashboard/datasets/multi-turn/${dataset.id}`,
  }));
}

export async function buildBenchmarkDatasetRows() {
  const [benchmarks, datasets] = await Promise.all([
    fetchEvalBenchmarks(),
    fetchEvalDatasets(),
  ]);
  const benchmarkDatasets = datasets.filter(isBenchmarkDataset);
  const latestById = new Map<string, (typeof benchmarkDatasets)[number]>();
  const totalRowsById = new Map<string, number>();

  for (const dataset of benchmarkDatasets) {
    const inferred = inferBenchmarkId(dataset) ?? (isBirdBenchmarkDataset(dataset) ? "bird" : null);
    if (!inferred) continue;
    const rowCount = parseRowCount(dataset.sourceMetadata?.["rowCount"]) ?? 0;
    totalRowsById.set(inferred, (totalRowsById.get(inferred) ?? 0) + rowCount);
    const existing = latestById.get(inferred);
    if (!existing || Date.parse(dataset.updatedAt) > Date.parse(existing.updatedAt)) {
      latestById.set(inferred, dataset);
    }
  }

  return benchmarks.map<DatasetManagerRow>((benchmark) => {
    const normalizedId = normalizeBenchmarkId(benchmark.id);
    const dataset = latestById.get(normalizedId);
    const rowCount = totalRowsById.get(normalizedId) ?? 0;
    const createdBy = dataset ? buildCreatedBy(dataset.projectId) : buildCreatedBy("benchmark");

    return {
      id: dataset?.id ?? benchmark.id,
      name: benchmark.name,
      projectCount: dataset?.projectId ? 1 : 0,
      status: dataset ? "imported" : "not-imported",
      rowCount,
      createdBy,
      createdAt: dataset?.createdAt ?? "",
      updatedAt: dataset?.updatedAt ?? "",
      href: `/dashboard/datasets/benchmark/${encodeURIComponent(benchmark.id)}`,
    };
  });
}
