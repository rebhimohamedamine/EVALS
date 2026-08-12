import { ProjectDashboardsOverview } from "@/components/dashboards/ProjectDashboardsOverview";
import { getProjectNameFromId } from "@/lib/api/dashboard";
import { listDashboardRecords } from "@/lib/api/dashboard-records";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

type ProjectDashboardPageProps = {
  params: {
    id: string;
  };
};

export default async function ProjectDashboardPage({ params }: ProjectDashboardPageProps) {
  const projectName = getProjectNameFromId(params.id);

  let dashboards: Awaited<ReturnType<typeof listDashboardRecords>> = [];
  let loadError: string | null = null;

  try {
    dashboards = await listDashboardRecords(params.id, forwardedCookieHeader());
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Failed to load dashboards.";
  }

  return (
    <ProjectDashboardsOverview
      projectId={params.id}
      projectName={projectName}
      initialDashboards={dashboards}
      loadError={loadError}
    />
  );
}
