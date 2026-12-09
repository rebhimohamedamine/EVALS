import { DashboardBuilder } from "@/components/dashboards/DashboardBuilder";
import { listAdaptiveMetrics } from "@/lib/api/adaptive-metrics";
import { fetchAlertMetrics } from "@/lib/api/alerts";
import { fetchDashboardProjects, getProjectNameFromId } from "@/lib/api/dashboard";
import { getDashboardRecord } from "@/lib/api/dashboard-records";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";
import { notFound } from "next/navigation";

type DashboardBuilderPageProps = {
  params: {
    id: string;
    dashboardId: string;
  };
};

export default async function DashboardBuilderPage({ params }: DashboardBuilderPageProps) {
  const projectName = getProjectNameFromId(params.id);

  const forwardedCookie = forwardedCookieHeader();

  let dashboard: Awaited<ReturnType<typeof getDashboardRecord>>;
  try {
    dashboard = await getDashboardRecord(params.dashboardId, forwardedCookie);
  } catch {
    notFound();
  }

  if (dashboard.projectId !== params.id) {
    notFound();
  }

  const [adaptiveResult, alertResult, projectsResult] = await Promise.allSettled([
    listAdaptiveMetrics(params.id, forwardedCookie),
    fetchAlertMetrics(params.id, forwardedCookie),
    fetchDashboardProjects({ lookback: "all" }, forwardedCookie),
  ]);

  const loadErrors: string[] = [];
  const settled = <T,>(result: PromiseSettledResult<T[]>, label: string): T[] => {
    if (result.status === "fulfilled") return result.value;
    const reason = result.reason instanceof Error ? result.reason.message : "unknown error";
    loadErrors.push(`${label}: ${reason}`);
    return [];
  };

  const adaptiveMetrics = settled(adaptiveResult, "Adaptive metrics");
  const alertMetrics = settled(alertResult, "Alert metrics");
  const projects = settled(projectsResult, "Projects");

  const metricsById = new Map<
    string,
    { id: string; name: string; description?: string; source: string }
  >();

  for (const metric of adaptiveMetrics) {
    metricsById.set(metric.id, {
      id: metric.id,
      name: metric.name,
      description: `Adaptive · ${metric.level}`,
      source: "adaptive",
    });
  }

  for (const metric of alertMetrics) {
    const id = `${metric.level}:${metric.id}`;
    if (!metricsById.has(metric.id) && !metricsById.has(id)) {
      metricsById.set(id, {
        id,
        name: metric.name,
        description: `${metric.source} · ${metric.level}`,
        source: metric.source,
      });
    }
  }

  return (
    <DashboardBuilder
      projectId={params.id}
      projectName={projectName}
      dashboard={dashboard}
      metrics={Array.from(metricsById.values()).sort((left, right) =>
        left.name.localeCompare(right.name),
      )}
      loadError={loadErrors.length > 0 ? loadErrors.join(" · ") : null}
      projects={projects.map((project) => ({
        projectId: project.projectId,
        name: project.name,
      }))}
    />
  );
}
