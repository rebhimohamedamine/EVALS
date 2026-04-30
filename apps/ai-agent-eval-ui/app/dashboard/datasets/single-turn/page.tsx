import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { DatasetsManagementTable } from "@/components/datasets/DatasetsManagementTable";
import { Button } from "@/components/ui/button";
import { buildSingleTurnDatasetRows } from "@/lib/server/dataset-management";

export default async function SingleTurnDatasetsPage() {
  let rows = [] as Awaited<ReturnType<typeof buildSingleTurnDatasetRows>>;
  let loadError: string | null = null;

  try {
    rows = await buildSingleTurnDatasetRows();
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Failed to load single-turn datasets.";
  }

  return (
    <div className="space-y-5">
      <Button asChild variant="outline" size="sm" className="w-fit">
        <Link href="/dashboard/datasets">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to dataset types
        </Link>
      </Button>

      <section className="rounded-[28px] border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-gray-900">Single turn datasets</h1>
        <p className="mt-2 text-sm text-gray-600">
          Manage one-shot evaluation datasets created in the backend.
        </p>
      </section>

      {loadError ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
          <p className="font-semibold">Single-turn datasets could not be loaded.</p>
          <p className="mt-1">{loadError}</p>
        </section>
      ) : null}

      <DatasetsManagementTable rows={rows} emptyMessage="No single-turn datasets found." />
    </div>
  );
}
