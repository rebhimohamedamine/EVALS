import { ProjectHeader } from "@/components/projects/ProjectHeader";
import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";
import { SectionCard } from "@/components/ui/SectionCard";

export default function LoadingOverviewPage() {
  return (
    <>
      <RouteLoadingProgress title="Loading project" label="Project overview" />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <ProjectHeader projectName="" />

          <div className="space-y-5 xl:max-h-[calc(100vh-290px)] xl:overflow-y-auto xl:pr-1">
            <SectionCard title="Observability" loading />
            <SectionCard title="Playgrounds" loading />
            <SectionCard title="Experiments" loading />
          </div>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
          <SectionCard title="Datasets" loading />
          <SectionCard title="Prompts" loading />
          <SectionCard title="Metrics" loading />
          <SectionCard title="Team" loading />
        </aside>
      </div>
    </>
  );
}
