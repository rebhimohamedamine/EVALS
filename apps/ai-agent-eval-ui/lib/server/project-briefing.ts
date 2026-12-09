import { fetchDashboardTraces } from "@/lib/api/dashboard";
import {
  fetchConversationDatasets,
  fetchEvalDatasets,
  fetchEvalPipelineRunsForPipelines,
  fetchEvalPipelines,
  fetchProjectTestRuns,
} from "@/lib/api/evaluation";
import { fetchPromptStudioPrompts } from "@/lib/api/prompt-studio";
import {
  buildTraceDayBuckets,
  flattenPipelineRuns,
} from "@/lib/project-activity";
import { buildWorkspaceOverview } from "@/lib/project-overview";
import type { DailyBriefingData } from "@/types/project-activity";
import type { EvalPipelineRunRecord } from "@/types/nocode-pipeline";

const OVERVIEW_TRACE_LIMIT = 100;
const OVERVIEW_PIPELINE_LIMIT = 8;

async function loadPipelineRuns(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<Array<EvalPipelineRunRecord & { pipelineName: string }>> {
  try {
    const pipelines = await fetchEvalPipelines(projectId, extraHeaders);
    const limited = pipelines.slice(0, OVERVIEW_PIPELINE_LIMIT);
    if (limited.length === 0) return [];

    const runs = await fetchEvalPipelineRunsForPipelines(
      limited.map((pipeline) => pipeline.id),
      extraHeaders,
    );
    const byPipelineId = new Map<string, EvalPipelineRunRecord[]>();
    for (const run of runs) {
      const list = byPipelineId.get(run.pipelineId) ?? [];
      list.push(run);
      byPipelineId.set(run.pipelineId, list);
    }

    return flattenPipelineRuns(
      limited.map((pipeline) => ({
        pipeline,
        runs: byPipelineId.get(pipeline.id) ?? [],
      })),
    );
  } catch {
    return [];
  }
}

/**
 * First-paint overview: skip heavy experiment / red-team / prompt-opt payloads.
 * Those pages remain the source of truth for deep detail.
 */
export async function loadDailyBriefing(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<DailyBriefingData> {
  const errors: string[] = [];

  const [
    testRuns,
    singleTurnDatasets,
    multiTurnDatasets,
    prompts,
    traces,
    pipelineRuns,
  ] = await Promise.all([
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
    fetchEvalDatasets(projectId, extraHeaders, {
      includeExampleCounts: false,
    }).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load datasets.");
      return [];
    }),
    fetchConversationDatasets(projectId, extraHeaders, {
      includeExampleCounts: false,
    }).catch((error) => {
      errors.push(
        error instanceof Error ? error.message : "Failed to load multi-turn datasets.",
      );
      return [];
    }),
    fetchPromptStudioPrompts(extraHeaders).catch((error) => {
      errors.push(error instanceof Error ? error.message : "Failed to load prompts.");
      return [];
    }),
    fetchDashboardTraces(
      { projectId, lookback: "30d", limit: OVERVIEW_TRACE_LIMIT },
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
    promptOptimizations: [],
    experimentRuns: [],
    redTeamRuns: [],
    pipelineRuns,
    traceDayBuckets,
  };

  const overview = buildWorkspaceOverview(activityInput, null);

  return {
    projectId,
    ...overview,
    loadError: errors.length > 0 ? (errors[0] ?? null) : null,
  };
}
