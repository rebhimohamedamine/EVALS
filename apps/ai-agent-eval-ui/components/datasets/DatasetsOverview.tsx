"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { CreateDatasetModal } from "@/components/datasets/CreateDatasetModal";
import { DatasetsManagementTable, DatasetManagerRow } from "@/components/datasets/DatasetsManagementTable";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type DatasetKind = "single-turn" | "multi-turn" | "benchmark";

function parseKind(value: string): DatasetKind {
  if (value === "multi-turn" || value === "benchmark") return value;
  return "single-turn";
}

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

function buildCreatedDatasetRow(
  dataset: { id: string; name: string; kind: "single-turn" | "multi-turn"; rowCount: number },
  listBase: string,
  projectId: string,
): DatasetManagerRow {
  const now = new Date().toISOString();

  return {
    id: dataset.id,
    name: dataset.name,
    projectCount: 1,
    rowCount: dataset.rowCount,
    createdBy: buildCreatedBy(projectId),
    createdAt: now,
    updatedAt: now,
    href: `${listBase}/${dataset.kind}/${dataset.id}`,
  };
}

function mergeDatasetRows(base: DatasetManagerRow[], extras: DatasetManagerRow[]) {
  const seen = new Set<string>();
  return [...extras, ...base].filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
}

export function DatasetsOverview({
  projectId,
  initialKind,
  singleTurnRows,
  multiTurnRows,
  benchmarkRows,
  loadError,
  listBase = "/dashboard/datasets",
}: {
  projectId: string;
  initialKind: string;
  singleTurnRows: DatasetManagerRow[];
  multiTurnRows: DatasetManagerRow[];
  benchmarkRows: DatasetManagerRow[];
  loadError: string | null;
  listBase?: string;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<DatasetKind>(() => parseKind(initialKind));
  const [showCreate, setShowCreate] = useState(false);
  const [extraSingleTurnRows, setExtraSingleTurnRows] = useState<DatasetManagerRow[]>([]);
  const [extraMultiTurnRows, setExtraMultiTurnRows] = useState<DatasetManagerRow[]>([]);

  useEffect(() => {
    setExtraSingleTurnRows((rows) =>
      rows.filter((row) => !singleTurnRows.some((existing) => existing.id === row.id)),
    );
  }, [singleTurnRows]);

  useEffect(() => {
    setExtraMultiTurnRows((rows) =>
      rows.filter((row) => !multiTurnRows.some((existing) => existing.id === row.id)),
    );
  }, [multiTurnRows]);

  const rows = useMemo(() => {
    if (kind === "multi-turn") {
      return mergeDatasetRows(multiTurnRows, extraMultiTurnRows);
    }
    if (kind === "benchmark") {
      return benchmarkRows;
    }
    return mergeDatasetRows(singleTurnRows, extraSingleTurnRows);
  }, [
    benchmarkRows,
    extraMultiTurnRows,
    extraSingleTurnRows,
    kind,
    multiTurnRows,
    singleTurnRows,
  ]);

  const emptyMessage =
    kind === "benchmark"
      ? "No benchmark datasets found."
      : kind === "multi-turn"
        ? "No multi-turn datasets found."
        : "No single-turn datasets found.";

  const createDatasetKind: DatasetKind =
    kind === "multi-turn" ? "multi-turn" : "single-turn";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={kind}
          onValueChange={(value) => {
            const nextKind = parseKind(value);
            setKind(nextKind);
            router.replace(`${listBase}?kind=${encodeURIComponent(nextKind)}`);
          }}
        >
          <TabsList>
            <TabsTrigger value="single-turn">Single turn</TabsTrigger>
            <TabsTrigger value="multi-turn">Multi turn</TabsTrigger>
            <TabsTrigger value="benchmark">Benchmark</TabsTrigger>
          </TabsList>
        </Tabs>

        <Button
          type="button"
          className="h-8 shrink-0 gap-2 px-3 text-[13px]"
          onClick={() => setShowCreate(true)}
          data-test="create-dataset-open"
        >
          <Plus className="h-3.5 w-3.5" />
          Create dataset
        </Button>
      </div>

      {loadError ? (
        <section className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Datasets could not be loaded.</p>
          <p className="mt-1">{loadError}</p>
        </section>
      ) : null}

      <DatasetsManagementTable rows={rows} emptyMessage={emptyMessage} />

      <CreateDatasetModal
        open={showCreate}
        projectId={projectId}
        datasetKind={createDatasetKind}
        onClose={() => setShowCreate(false)}
        onCreated={(dataset) => {
          const row = buildCreatedDatasetRow(dataset, listBase, projectId);
          const nextKind = dataset.kind;

          setKind(nextKind);
          router.replace(`${listBase}?kind=${encodeURIComponent(nextKind)}`);

          if (dataset.kind === "multi-turn") {
            setExtraMultiTurnRows((rows) => mergeDatasetRows(rows, [row]));
          } else {
            setExtraSingleTurnRows((rows) => mergeDatasetRows(rows, [row]));
          }

          setShowCreate(false);
          router.refresh();
        }}
      />
    </div>
  );
}
