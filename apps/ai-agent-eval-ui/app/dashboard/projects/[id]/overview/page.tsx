import { ExperimentsCard } from "@/components/projects/ExperimentsCard";
import { ObservabilityTable } from "@/components/projects/ObservabilityTable";
import { PlaygroundTable } from "@/components/projects/PlaygroundTable";
import { ProjectHeader } from "@/components/projects/ProjectHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResourceList } from "@/components/ui/ResourceList";
import {
  buildExperimentSummariesFromTraces,
  buildObservabilityStreams,
  fetchProjectObservabilityTraces,
  fetchTraceDetailMetricsForTraces,
  getProjectNameFromId,
} from "@/lib/api/dashboard";
import {
  getOverviewPlaygrounds,
  getOverviewResources,
} from "@/lib/mock-dashboard-data";

type OverviewPageProps = {
  params: {
    id: string;
  };
};

export default async function OverviewPage({ params }: OverviewPageProps) {
  let traces = [] as Awaited<ReturnType<typeof fetchProjectObservabilityTraces>>;
  let observability = [] as ReturnType<typeof buildObservabilityStreams>;
  let traceDetailMetricsByTraceId = {};

  try {
    traces = await fetchProjectObservabilityTraces(params.id);
    traceDetailMetricsByTraceId = await fetchTraceDetailMetricsForTraces(traces);
    observability = buildObservabilityStreams(traces);
  } catch {
    traces = [];
    traceDetailMetricsByTraceId = {};
    observability = [];
  }

  const playgrounds = getOverviewPlaygrounds(params.id);
  const experiments = buildExperimentSummariesFromTraces(traces, traceDetailMetricsByTraceId);
  const resources = getOverviewResources(params.id);
  const projectName = getProjectNameFromId(params.id);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-5">
        <ProjectHeader projectName={projectName} />

        <div className="space-y-5 xl:max-h-[calc(100vh-290px)] xl:overflow-y-auto xl:pr-1">
          <ObservabilityTable rows={observability} projectId={params.id} />
          <PlaygroundTable rows={playgrounds} />
          <ExperimentsCard experiments={experiments} />
        </div>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
        <ResourceList title="Datasets" items={resources.datasets} actionLabel="Create Dataset" />
        <ResourceList title="Prompts" items={resources.prompts} actionLabel="Create Prompt" />
        <ResourceList title="Metrics" items={resources.metrics} />

        <article className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md">
          <h3 className="text-sm font-semibold text-gray-900">Team</h3>

          <ul className="mt-3 space-y-2">
            {resources.team.map((member) => (
              <li
                key={member.id}
                className="flex items-center justify-between rounded-md border border-gray-200 bg-gray-50 px-3 py-2"
              >
                <span className="text-sm text-gray-700">{member.name}</span>
                <span className="text-xs text-gray-500">{member.role}</span>
              </li>
            ))}
          </ul>

          <div className="mt-4 flex gap-2">
            <Input type="email" placeholder="Email" className="h-9" />
            <Button size="sm">Invite</Button>
          </div>
        </article>
      </aside>
    </div>
  );
}
