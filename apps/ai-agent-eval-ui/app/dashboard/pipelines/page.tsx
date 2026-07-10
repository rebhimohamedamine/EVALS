import { PipelineBuilder } from "@/components/pipelines/PipelineBuilder";
import {
  fetchEvalBenchmarks,
  fetchEvalConnectors,
  fetchEvalDatasets,
  fetchEvalPipelines,
  isBenchmarkDataset,
} from "@/lib/api/evaluation";
import type { EvalBenchmarkDefinition } from "@/lib/api/evaluation";
import type { EvalConnector, EvalPipeline } from "@/types/nocode-pipeline";
import type { EvalDataset } from "@/types/evaluation";

type PipelinesPageProps = {
  searchParams?: {
    projectId?: string;
  };
};

export default async function PipelinesPage({ searchParams }: PipelinesPageProps) {
  const projectId = searchParams?.projectId?.trim() || undefined;
  let connectors: EvalConnector[] = [];
  let datasets: EvalDataset[] = [];
  let benchmarkDatasets: EvalDataset[] = [];
  let benchmarks: EvalBenchmarkDefinition[] = [];
  let pipelines: EvalPipeline[] = [];

  try {
    const [connectorRows, datasetRows, pipelineRows, benchmarkRows] = await Promise.all([
      fetchEvalConnectors(projectId),
      fetchEvalDatasets(),
      fetchEvalPipelines(projectId),
      fetchEvalBenchmarks(),
    ]);

    connectors = connectorRows;
    datasets = datasetRows.filter((dataset) => !isBenchmarkDataset(dataset));
    benchmarkDatasets = datasetRows.filter(isBenchmarkDataset);
    benchmarks = benchmarkRows;
    pipelines = pipelineRows;
  } catch {
    connectors = [];
    datasets = [];
    benchmarkDatasets = [];
    benchmarks = [];
    pipelines = [];
  }

  return (
    <PipelineBuilder
      connectors={connectors}
      datasets={datasets}
      benchmarkDatasets={benchmarkDatasets}
      benchmarks={benchmarks}
      pipelines={pipelines}
    />
  );
}
