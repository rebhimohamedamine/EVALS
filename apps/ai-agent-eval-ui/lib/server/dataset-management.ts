import {
  fetchConversationDatasets,
  fetchEvalBenchmarks,
  fetchEvalDatasets,
  isBenchmarkDataset,
  isBirdBenchmarkDataset,
} from "@/lib/api/evaluation";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";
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

function inferBenchmarkId(dataset: { name: string; sourceMetadata?: Record<string, unknown> }) {
  const rawId = dataset.sourceMetadata?.["benchmarkId"];
  if (typeof rawId === "string") {
    return normalizeBenchmarkId(rawId);
  }

  const name = normalizeBenchmarkId(dataset.name);
  const compactName = name.replace(/[^a-z0-9]/g, "");
  if (name.includes("relbench")) return "relbench";
  if (name.includes("beaver")) return "beaver";
  if (name.includes("wikisql")) return "wikisql";
  if (compactName.includes("spider2")) return "spider2-lite";
  if (name.includes("spider")) return "spider";
  if (name.includes("bird")) return "bird";
  return null;
}

type DatasetRowOptions = {
  projectId?: string;
  listBase?: string;
};

export async function buildSingleTurnDatasetRows(options: DatasetRowOptions = {}) {
  const listBase = options.listBase ?? "/dashboard/datasets";
  const datasets = (await fetchEvalDatasets(options.projectId, forwardedCookieHeader())).filter(
    (dataset) => !isBenchmarkDataset(dataset),
  );
  const sorted = sortByUpdatedAt(datasets);
  return sorted.map<DatasetManagerRow>((dataset) => ({
    id: dataset.id,
    name: dataset.name,
    projectCount: dataset.projectId ? 1 : 0,
    rowCount: dataset.exampleCount ?? 0,
    createdBy: buildCreatedBy(dataset.projectId),
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
    href: `${listBase}/single-turn/${dataset.id}`,
  }));
}

export async function buildMultiTurnDatasetRows(options: DatasetRowOptions = {}) {
  const listBase = options.listBase ?? "/dashboard/datasets";
  const datasets = await fetchConversationDatasets(options.projectId, forwardedCookieHeader());
  const sorted = sortByUpdatedAt(datasets);
  return sorted.map<DatasetManagerRow>((dataset) => ({
    id: dataset.id,
    name: dataset.name,
    projectCount: dataset.projectId ? 1 : 0,
    rowCount: dataset.exampleCount ?? 0,
    createdBy: buildCreatedBy(dataset.projectId),
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
    href: `${listBase}/multi-turn/${dataset.id}`,
  }));
}

export async function buildBenchmarkDatasetRows(options: DatasetRowOptions = {}) {
  const cookie = forwardedCookieHeader();
  const [benchmarks, datasets] = await Promise.all([
    fetchEvalBenchmarks(cookie),
    fetchEvalDatasets(options.projectId, cookie),
  ]);
  const benchmarkDatasets = datasets.filter(isBenchmarkDataset);
  const latestById = new Map<string, (typeof benchmarkDatasets)[number]>();

  for (const dataset of benchmarkDatasets) {
    const inferred = inferBenchmarkId(dataset) ?? (isBirdBenchmarkDataset(dataset) ? "bird" : null);
    if (!inferred) continue;
    const existing = latestById.get(inferred);
    if (!existing || Date.parse(dataset.updatedAt) > Date.parse(existing.updatedAt)) {
      latestById.set(inferred, dataset);
    }
  }

  return benchmarks.map<DatasetManagerRow>((benchmark) => {
    const normalizedId = normalizeBenchmarkId(benchmark.id);
    const dataset = latestById.get(normalizedId);
    const createdBy = dataset ? buildCreatedBy(dataset.projectId) : buildCreatedBy("benchmark");

    return {
      id: dataset?.id ?? benchmark.id,
      name: benchmark.name,
      projectCount: dataset?.projectId ? 1 : 0,
      status: dataset ? "imported" : "not-imported",
      rowCount: dataset?.exampleCount ?? 0,
      createdBy,
      createdAt: dataset?.createdAt ?? "",
      updatedAt: dataset?.updatedAt ?? "",
      href: `${options.listBase ?? "/dashboard/datasets"}/benchmark/${encodeURIComponent(benchmark.id)}`,
    };
  });
}
