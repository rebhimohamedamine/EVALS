import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { BirdBenchmarkTable } from "@/components/datasets/BirdBenchmarkTable";
import { DatasetVersionHistoryPanel } from "@/components/datasets/DatasetVersionHistoryPanel";
import {
  ConversationExamplesList,
  SingleTurnExamplesTable,
} from "@/components/datasets/DatasetExamples";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  fetchConversationDatasetVersions,
  fetchEvalDatasetVersions,
} from "@/lib/api/dataset-versions";
import {
  fetchConversationDatasetWithExamples,
  fetchEvalDatasetWithExamples,
  fetchEvalDatasets,
  isBenchmarkDataset,
  isBirdBenchmarkDataset,
} from "@/lib/api/evaluation";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

type DatasetDetailPageProps = {
  params: {
    id: string;
    kind: string;
    datasetId: string;
  };
};

function parseKind(value: string) {
  if (value === "single-turn" || value === "multi-turn" || value === "benchmark") {
    return value;
  }

  return null;
}

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

function normalizeBenchmarkId(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, "-");
}

function inferBenchmarkId(dataset: {
  name: string;
  sourceMetadata?: Record<string, unknown>;
}) {
  const rawId = dataset.sourceMetadata?.["benchmarkId"];
  if (typeof rawId === "string") {
    return normalizeBenchmarkId(rawId);
  }

  const name = normalizeBenchmarkId(dataset.name);
  const compactName = name.replace(/[^a-z0-9]/g, "");
  if (name.includes("relbench")) return "relbench";
  if (name.includes("wikisql")) return "wikisql";
  if (compactName.includes("spider2")) return "spider2-lite";
  if (name.includes("spider")) return "spider";
  if (name.includes("bird")) return "bird";
  return null;
}

export default async function ProjectDatasetDetailPage({ params }: DatasetDetailPageProps) {
  const kind = parseKind(params.kind);
  if (!kind) {
    notFound();
  }

  const listBasePath = `/dashboard/projects/${params.id}/datasets`;

  if (kind === "single-turn") {
    const versionsResponse = await fetchEvalDatasetVersions(
      params.datasetId,
      forwardedCookieHeader(),
    );
    const { dataset, examples: currentExamples } = await fetchEvalDatasetWithExamples(
      params.datasetId,
      forwardedCookieHeader(),
      { scope: "current" },
    );
    const { examples: allExamples } = await fetchEvalDatasetWithExamples(
      params.datasetId,
      forwardedCookieHeader(),
    );

    return (
      <div className="space-y-5">
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link href={`${listBasePath}?kind=single-turn`}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to single-turn datasets
          </Link>
        </Button>

        <nav
          className="flex min-w-0 items-center gap-2 text-sm font-medium text-gray-500"
          aria-label="Dataset hierarchy"
        >
          <span>Single turn</span>
          <span className="text-gray-300">/</span>
          <span className="truncate text-gray-900" title={dataset.name}>
            {dataset.name}
          </span>
        </nav>

        <Tabs defaultValue="data">
          <TabsList>
            <TabsTrigger value="data">Data table</TabsTrigger>
            <TabsTrigger value="versions">Version history</TabsTrigger>
          </TabsList>
          <TabsContent value="data">
            <SingleTurnExamplesTable title="Examples" examples={currentExamples} />
          </TabsContent>
          <TabsContent value="versions">
            <DatasetVersionHistoryPanel
              datasetId={params.datasetId}
              datasetKind="single-turn"
              versions={versionsResponse.versions}
              currentVersionId={versionsResponse.currentVersionId}
              examples={allExamples}
            />
          </TabsContent>
        </Tabs>
      </div>
    );
  }

  if (kind === "multi-turn") {
    const versionsResponse = await fetchConversationDatasetVersions(
      params.datasetId,
      forwardedCookieHeader(),
    );
    const { dataset, examples: currentExamples } = await fetchConversationDatasetWithExamples(
      params.datasetId,
      forwardedCookieHeader(),
      { scope: "current" },
    );
    const { examples: allExamples } = await fetchConversationDatasetWithExamples(
      params.datasetId,
      forwardedCookieHeader(),
    );

    return (
      <div className="space-y-5">
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link href={`${listBasePath}?kind=multi-turn`}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to multi-turn datasets
          </Link>
        </Button>

        <header className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Multi turn dataset
          </div>
          <div className="min-w-0">
            <h1
              className="truncate text-2xl font-semibold text-gray-900"
              title={dataset.name}
            >
              {dataset.name}
            </h1>
            <p className="mt-1 text-sm text-gray-600">
              {dataset.description || "No description"}
            </p>
            <p className="mt-2 text-sm text-gray-500">
              Project: {dataset.projectId} · Updated: {formatTimestamp(dataset.updatedAt)}
            </p>
          </div>
        </header>

        <Tabs defaultValue="data">
          <TabsList>
            <TabsTrigger value="data">Data table</TabsTrigger>
            <TabsTrigger value="versions">Version history</TabsTrigger>
          </TabsList>
          <TabsContent value="data">
            <ConversationExamplesList title="Examples" examples={currentExamples} />
          </TabsContent>
          <TabsContent value="versions">
            <DatasetVersionHistoryPanel
              datasetId={params.datasetId}
              datasetKind="multi-turn"
              versions={versionsResponse.versions}
              currentVersionId={versionsResponse.currentVersionId}
              examples={allExamples}
            />
          </TabsContent>
        </Tabs>
      </div>
    );
  }

  const benchmarkDatasets = (
    await fetchEvalDatasets(params.id, forwardedCookieHeader())
  ).filter(isBenchmarkDataset);
  const normalizedBenchmarkId = normalizeBenchmarkId(params.datasetId);
  const matchingBenchmarkDatasets = benchmarkDatasets.filter((dataset) => {
    const inferred = inferBenchmarkId(dataset) ?? (isBirdBenchmarkDataset(dataset) ? "bird" : null);
    return inferred === normalizedBenchmarkId;
  });
  const latestBenchmarkDataset = [...matchingBenchmarkDatasets].sort(
    (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
  )[0];

  if (!latestBenchmarkDataset) {
    notFound();
  }

  let examples: Awaited<ReturnType<typeof fetchEvalDatasetWithExamples>>["examples"] = [];

  if (latestBenchmarkDataset) {
    const detail = await fetchEvalDatasetWithExamples(
      latestBenchmarkDataset.id,
      forwardedCookieHeader(),
    );
    examples = detail.examples;
  }

  const benchmarkTitle =
    typeof latestBenchmarkDataset.sourceMetadata?.["benchmarkTitle"] === "string"
      ? latestBenchmarkDataset.sourceMetadata["benchmarkTitle"]
      : params.datasetId;

  return (
    <div className="space-y-5">
      <Button asChild variant="outline" size="sm" className="w-fit">
        <Link href={`${listBasePath}?kind=benchmark`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to benchmark datasets
        </Link>
      </Button>

      <header className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          Benchmark
        </div>
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-gray-900">{benchmarkTitle}</h1>
          <p className="mt-1 text-sm text-gray-600">
            Benchmark examples from the latest imported dataset available in the eval backend.
          </p>
          <p className="mt-2 text-sm text-gray-500">
            Source dataset: {latestBenchmarkDataset.name} · Updated:{" "}
            {formatTimestamp(latestBenchmarkDataset.updatedAt)}
          </p>
        </div>
      </header>

      {params.datasetId === "bird" ? (
        <BirdBenchmarkTable datasetName={latestBenchmarkDataset.name} examples={examples} />
      ) : (
        <SingleTurnExamplesTable title="Benchmark examples" examples={examples} />
      )}
    </div>
  );
}
