import { PipelineBuilder } from "@/components/pipelines/PipelineBuilder";
import {
  fetchEvalBenchmarks,
  fetchEvalConnectors,
  fetchEvalDatasets,
  fetchEvalPipelines,
  isBenchmarkDataset,
} from "@/lib/api/evaluation";
import type { EvalBenchmarkDefinition } from "@/lib/api/evaluation";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";
import type { EvalConnector, EvalPipeline } from "@/types/nocode-pipeline";
import type { EvalDataset } from "@/types/evaluation";

type PipelinesPageProps = {
  params: {
    id: string;
  };
};

export default async function ProjectPipelinesPage({ params }: PipelinesPageProps) {
  const projectId = params.id;
  let connectors: EvalConnector[] = [];
  let datasets: EvalDataset[] = [];
  let benchmarkDatasets: EvalDataset[] = [];
  let benchmarks: EvalBenchmarkDefinition[] = [];
  let pipelines: EvalPipeline[] = [];

  try {
    const forwardedCookie = forwardedCookieHeader();
    const [connectorRows, datasetRows, pipelineRows, benchmarkRows] = await Promise.all([
      fetchEvalConnectors(projectId, forwardedCookie),
      fetchEvalDatasets(projectId, forwardedCookie),
      fetchEvalPipelines(projectId, forwardedCookie),
      fetchEvalBenchmarks(forwardedCookie),
    ]);

    connectors = connectorRows;
    datasets = datasetRows.filter((dataset) => !isBenchmarkDataset(dataset));
    benchmarkDatasets = datasetRows.filter(isBenchmarkDataset);
    benchmarks = benchmarkRows;
    pipelines = pipelineRows;
  } catch (loadError) {
    console.error("Failed to load pipelines workspace data on server", loadError);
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
      defaultProjectId={projectId}
      metricsBasePath={`/dashboard/projects/${projectId}/metrics`}
    />
  );
}
