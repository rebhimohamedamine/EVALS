import { RouteLoadingProgress } from "@/components/progress/RouteLoadingProgress";

export default function LoadingOverviewPage() {
  return (
    <>
      <RouteLoadingProgress title="Loading project" label="Workspace overview" />
      <div className="mx-auto max-w-6xl space-y-8">
        <div className="h-8 w-56 animate-pulse rounded bg-border" />
        <div className="h-4 w-40 animate-pulse rounded bg-border" />
        <div className="h-24 animate-pulse rounded-card bg-border/60" />
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-border xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="h-[108px] bg-surface" />
          ))}
        </div>
        <div className="h-40 animate-pulse rounded bg-border/40" />
      </div>
    </>
  );
}
