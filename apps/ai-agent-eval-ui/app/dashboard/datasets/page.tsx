import { DatasetsOverview } from "@/components/datasets/DatasetsOverview";
import {
  buildBenchmarkDatasetRows,
  buildMultiTurnDatasetRows,
  buildSingleTurnDatasetRows,
} from "@/lib/server/dataset-management";

type DatasetsPageProps = {
  searchParams?: {
    kind?: string;
  };
};

export default async function DatasetsPage({ searchParams }: DatasetsPageProps) {
  const initialKind = searchParams?.kind ?? "single-turn";

  let singleTurnRows = [] as Awaited<ReturnType<typeof buildSingleTurnDatasetRows>>;
  let multiTurnRows = [] as Awaited<ReturnType<typeof buildMultiTurnDatasetRows>>;
  let benchmarkRows = [] as Awaited<ReturnType<typeof buildBenchmarkDatasetRows>>;
  let loadError: string | null = null;

  try {
    [singleTurnRows, multiTurnRows, benchmarkRows] = await Promise.all([
      buildSingleTurnDatasetRows(),
      buildMultiTurnDatasetRows(),
      buildBenchmarkDatasetRows(),
    ]);
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Failed to load datasets.";
  }

  return (
    <DatasetsOverview
      initialKind={initialKind}
      singleTurnRows={singleTurnRows}
      multiTurnRows={multiTurnRows}
      benchmarkRows={benchmarkRows}
      loadError={loadError}
    />
  );
}
