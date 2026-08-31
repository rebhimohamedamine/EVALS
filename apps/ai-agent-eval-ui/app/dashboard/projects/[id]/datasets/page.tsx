import { DatasetsOverview } from "@/components/datasets/DatasetsOverview";
import {
  buildBenchmarkDatasetRows,
  buildMultiTurnDatasetRows,
  buildSingleTurnDatasetRows,
} from "@/lib/server/dataset-management";

type DatasetsPageProps = {
  params: {
    id: string;
  };
  searchParams?: {
    kind?: string;
  };
};

export default async function ProjectDatasetsPage({ params, searchParams }: DatasetsPageProps) {
  const listBase = `/dashboard/projects/${params.id}/datasets`;
  const initialKind = searchParams?.kind ?? "single-turn";
  const options = { projectId: params.id, listBase };

  let singleTurnRows = [] as Awaited<ReturnType<typeof buildSingleTurnDatasetRows>>;
  let multiTurnRows = [] as Awaited<ReturnType<typeof buildMultiTurnDatasetRows>>;
  let benchmarkRows = [] as Awaited<ReturnType<typeof buildBenchmarkDatasetRows>>;
  let loadError: string | null = null;

  try {
    [singleTurnRows, multiTurnRows, benchmarkRows] = await Promise.all([
      buildSingleTurnDatasetRows(options),
      buildMultiTurnDatasetRows(options),
      buildBenchmarkDatasetRows(options),
    ]);
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Failed to load datasets.";
  }

  return (
    <DatasetsOverview
      projectId={params.id}
      initialKind={initialKind}
      singleTurnRows={singleTurnRows}
      multiTurnRows={multiTurnRows}
      benchmarkRows={benchmarkRows}
      loadError={loadError}
      listBase={listBase}
    />
  );
}
