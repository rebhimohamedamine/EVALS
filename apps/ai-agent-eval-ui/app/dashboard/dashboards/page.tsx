import { OrgDashboardsOverview } from "@/components/dashboards/OrgDashboardsOverview";
import { fetchHomeProjects } from "@/lib/api/dashboard";
import { listDashboardRecords } from "@/lib/api/dashboard-records";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

export default async function OrgDashboardsPage() {
  const forwarded = forwardedCookieHeader();

  let projects: Awaited<ReturnType<typeof fetchHomeProjects>> = [];
  let dashboards: Awaited<ReturnType<typeof listDashboardRecords>> = [];
  let loadError: string | null = null;

  try {
    [projects, dashboards] = await Promise.all([
      fetchHomeProjects(undefined, forwarded),
      listDashboardRecords(undefined, forwarded),
    ]);
  } catch (error) {
    loadError = error instanceof Error ? error.message : "Failed to load dashboards.";
  }

  return (
    <OrgDashboardsOverview
      projects={projects}
      initialDashboards={dashboards}
      loadError={loadError}
    />
  );
}
