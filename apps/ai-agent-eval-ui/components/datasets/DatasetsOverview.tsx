"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { DatasetsManagementTable, DatasetManagerRow } from "@/components/datasets/DatasetsManagementTable";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type DatasetKind = "single-turn" | "multi-turn" | "benchmark";

function parseKind(value: string): DatasetKind {
  if (value === "multi-turn" || value === "benchmark") return value;
  return "single-turn";
}

export function DatasetsOverview({
  initialKind,
  singleTurnRows,
  multiTurnRows,
  benchmarkRows,
  loadError,
  listBase = "/dashboard/datasets",
}: {
  initialKind: string;
  singleTurnRows: DatasetManagerRow[];
  multiTurnRows: DatasetManagerRow[];
  benchmarkRows: DatasetManagerRow[];
  loadError: string | null;
  listBase?: string;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<DatasetKind>(() => parseKind(initialKind));

  const rows = useMemo(() => {
    if (kind === "multi-turn") return multiTurnRows;
    if (kind === "benchmark") return benchmarkRows;
    return singleTurnRows;
  }, [benchmarkRows, kind, multiTurnRows, singleTurnRows]);

  const emptyMessage =
    kind === "benchmark"
      ? "No benchmark datasets found."
      : kind === "multi-turn"
        ? "No multi-turn datasets found."
        : "No single-turn datasets found.";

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
      </div>

      {loadError ? (
        <section className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Datasets could not be loaded.</p>
          <p className="mt-1">{loadError}</p>
        </section>
      ) : null}

      <DatasetsManagementTable rows={rows} emptyMessage={emptyMessage} />
    </div>
  );
}
