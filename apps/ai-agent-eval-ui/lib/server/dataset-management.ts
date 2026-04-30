import {
  fetchConversationDatasetWithExamples,
  fetchConversationDatasets,
  fetchEvalDatasetWithExamples,
  fetchEvalDatasets,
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

export async function buildSingleTurnDatasetRows() {
  const datasets = (await fetchEvalDatasets()).filter((dataset) => !isBirdBenchmarkDataset(dataset));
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
  const datasets = (await fetchEvalDatasets()).filter(isBirdBenchmarkDataset);
  const sorted = sortByUpdatedAt(datasets);
  const latest = sorted[0];

  let rowCount = 0;
  if (latest) {
    const detail = await fetchEvalDatasetWithExamples(latest.id);
    rowCount = detail.examples.length;
  }

  const uniqueProjects = new Set(datasets.map((dataset) => dataset.projectId).filter(Boolean));

  return latest
    ? [
        {
          id: "bird",
          name: "BIRD",
          projectCount: uniqueProjects.size,
          rowCount,
          createdBy: buildCreatedBy(latest.projectId),
          createdAt: latest.createdAt,
          updatedAt: latest.updatedAt,
          href: "/dashboard/datasets/benchmark/bird",
        } satisfies DatasetManagerRow,
      ]
    : [];
}
