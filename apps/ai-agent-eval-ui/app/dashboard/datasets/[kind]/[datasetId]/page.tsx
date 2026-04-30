import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { BirdBenchmarkTable } from "@/components/datasets/BirdBenchmarkTable";
import { ConversationExamplesList, SingleTurnExamplesTable } from "@/components/datasets/DatasetExamples";
import { Button } from "@/components/ui/button";
import {
  fetchConversationDatasetWithExamples,
  fetchEvalDatasetWithExamples,
  fetchEvalDatasets,
  isBirdBenchmarkDataset,
} from "@/lib/api/evaluation";

type DatasetDetailPageProps = {
  params: {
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

export default async function DatasetDetailPage({ params }: DatasetDetailPageProps) {
  const kind = parseKind(params.kind);
  if (!kind) {
    notFound();
  }

  if (kind === "single-turn") {
    const { dataset, examples } = await fetchEvalDatasetWithExamples(params.datasetId);

    return (
      <div className="space-y-5">
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link href="/dashboard/datasets/single-turn">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to single-turn datasets
          </Link>
        </Button>

        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Single turn dataset</p>
          <h1 className="mt-2 text-2xl font-semibold text-gray-900">{dataset.name}</h1>
          <p className="mt-2 text-sm text-gray-600">{dataset.description || "No description"}</p>
          <p className="mt-3 text-sm text-gray-500">
            Project: {dataset.projectId} · Updated: {formatTimestamp(dataset.updatedAt)}
          </p>
        </section>

        <SingleTurnExamplesTable title="Examples" examples={examples} />
      </div>
    );
  }

  if (kind === "multi-turn") {
    const { dataset, examples } = await fetchConversationDatasetWithExamples(params.datasetId);

    return (
      <div className="space-y-5">
        <Button asChild variant="outline" size="sm" className="w-fit">
          <Link href="/dashboard/datasets/multi-turn">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to multi-turn datasets
          </Link>
        </Button>

        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Multi turn dataset</p>
          <h1 className="mt-2 text-2xl font-semibold text-gray-900">{dataset.name}</h1>
          <p className="mt-2 text-sm text-gray-600">{dataset.description || "No description"}</p>
          <p className="mt-3 text-sm text-gray-500">
            Project: {dataset.projectId} · Updated: {formatTimestamp(dataset.updatedAt)}
          </p>
        </section>

        <ConversationExamplesList title="Examples" examples={examples} />
      </div>
    );
  }

  if (params.datasetId !== "bird") {
    notFound();
  }

  const birdDatasets = (await fetchEvalDatasets()).filter(isBirdBenchmarkDataset);
  const latestBirdDataset = [...birdDatasets].sort(
    (left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt),
  )[0];

  let examples: Awaited<ReturnType<typeof fetchEvalDatasetWithExamples>>["examples"] = [];

  if (latestBirdDataset) {
    const detail = await fetchEvalDatasetWithExamples(latestBirdDataset.id);
    examples = detail.examples;
  }

  return (
    <div className="space-y-5">
      <Button asChild variant="outline" size="sm" className="w-fit">
        <Link href="/dashboard/datasets/benchmark">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to benchmark datasets
        </Link>
      </Button>

      <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Benchmark</p>
        <h1 className="mt-2 text-2xl font-semibold text-gray-900">BIRD</h1>
        <p className="mt-2 text-sm text-gray-600">
          Benchmark examples from the latest BIRD dataset available in the eval backend.
        </p>
        <p className="mt-3 text-sm text-gray-500">
          Source dataset: {latestBirdDataset?.name ?? "No BIRD dataset found"} · Updated:{" "}
          {latestBirdDataset ? formatTimestamp(latestBirdDataset.updatedAt) : "-"}
        </p>
      </section>

      <BirdBenchmarkTable datasetName={latestBirdDataset?.name ?? "BIRD"} examples={examples} />
    </div>
  );
}
