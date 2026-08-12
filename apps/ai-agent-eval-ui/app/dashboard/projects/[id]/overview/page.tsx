import { TestRunsOverview } from "@/components/test-runs/TestRunsOverview";
import { fetchProjectTestRuns } from "@/lib/api/evaluation";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";
import type { TestRunsResponse } from "@/types/evaluation-run-series";

type OverviewPageProps = {
  params: {
    id: string;
  };
};

function emptyTestRuns(projectId: string): TestRunsResponse {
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
}

export default async function OverviewPage({ params }: OverviewPageProps) {
  let data = emptyTestRuns(params.id);
  try {
    data = await fetchProjectTestRuns(params.id, undefined, forwardedCookieHeader());
  } catch {
    data = emptyTestRuns(params.id);
  }

  return <TestRunsOverview projectId={params.id} initialData={data} />;
}
