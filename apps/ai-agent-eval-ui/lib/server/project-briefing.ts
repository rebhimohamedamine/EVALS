import { getMe } from "@/lib/api/auth";
import { fetchDashboardTraces } from "@/lib/api/dashboard";
import {
  fetchConversationDatasets,
  fetchEvalDatasets,
  fetchEvalPipelineRuns,
  fetchEvalPipelines,
  fetchProjectTestRuns,
} from "@/lib/api/evaluation";
import { fetchPromptOptimizationReports } from "@/lib/api/prompt-optimizations";
import { fetchPromptStudioPrompts } from "@/lib/api/prompt-studio";
import { fetchRedTeamRuns } from "@/lib/api/red-team-runs";
import { fetchExperimentWorkspace } from "@/lib/api/repository-experiments";
import {
  buildTraceDayBuckets,
  flattenPipelineRuns,
} from "@/lib/project-activity";
import { buildWorkspaceOverview } from "@/lib/project-overview";
import type { DailyBriefingData } from "@/types/project-activity";
import type { EvalPipelineRunRecord } from "@/types/nocode-pipeline";

async function loadPipelineRuns(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<Array<EvalPipelineRunRecord & { pipelineName: string }>> {
  try {
    const pipelines = await fetchEvalPipelines(projectId, extraHeaders);
    const limited = pipelines.slice(0, 8);
    const runsByPipeline = await Promise.all(
      limited.map(async (pipeline) => {
        try {
          const runs = await fetchEvalPipelineRuns(pipeline.id);
          return { pipeline, runs };
        } catch {
          return { pipeline, runs: [] as EvalPipelineRunRecord[] };
        }
      }),
    );
    return flattenPipelineRuns(runsByPipeline);
  } catch {
    return [];
  }
}

export async function loadDailyBriefing(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<DailyBriefingData> {
  const errors: string[] = [];

  const [
    session,
    testRuns,
    singleTurnDatasets,
    multiTurnDatasets,
    prompts,
    promptOptimizations,
    experimentWorkspace,
    redTeamRunsResult,
    traces,
    pipelineRuns,
  ] = await Promise.all([
    getMe().catch(() => null),
    fetchProjectTestRuns(projectId, undefined, extraHeaders).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load eval runs.");
      return {
        projectId,
        series: [],
        summary: {
          seriesCount: 0,
          runCount: 0,
          singleTurnCount: 0,
          multiTurnCount: 0,
          benchmarkCount: 0,
        },
      };
    }),
    fetchEvalDatasets(projectId, extraHeaders).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load datasets.");
      return [];
    }),
    fetchConversationDatasets(projectId, extraHeaders).catch((error) => {
      errors.push(
        error instanceof Error ? error.message : "Failed to load multi-turn datasets.",
      );
      return [];
    }),
    fetchPromptStudioPrompts(extraHeaders).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load prompts.");
      return [];
    }),
    fetchPromptOptimizationReports(projectId, extraHeaders).catch((error) => {
      errors.push(
        error instanceof Error ? error.message : "Failed to load prompt optimizations.",
      );
      return [];
    }),
    fetchExperimentWorkspace(projectId).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load experiments.");
      return { repository: null, experiments: [], runs: [], error: null };
    }),
    fetchRedTeamRuns(projectId).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load red team runs.");
      return { runs: [] };
    }),
    fetchDashboardTraces(
      { projectId, lookback: "30d", limit: 500 },
      extraHeaders,
    ).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load traces.");
      return [];
    }),
    loadPipelineRuns(projectId, extraHeaders),
  ]);

  const traceDayBuckets = buildTraceDayBuckets(
    traces.map((trace) => trace.startTime),
  );

  const activityInput = {
    projectId,
    testRunSeries: testRuns.series,
    singleTurnDatasets,
    multiTurnDatasets,
    prompts,
    promptOptimizations,
    experimentRuns: experimentWorkspace.runs,
    redTeamRuns: redTeamRunsResult.runs,
    pipelineRuns,
    traceDayBuckets,
  };

  const overview = buildWorkspaceOverview(activityInput, session?.user?.email);

  return {
    projectId,
    ...overview,
    loadError: errors.length > 0 ? (errors[0] ?? null) : null,
  };
}
