import { fetchDashboardTraces } from "@/lib/api/dashboard";

/** Cheap existence check for the setup "waiting for traces" chip. */
export async function hasAnyTracesForProject(
  projectId: string,
  extraHeaders?: HeadersInit,
): Promise<boolean> {
  const id = projectId.trim();
  if (!id) return false;

  const traces = await fetchDashboardTraces(
    {
      projectId: id,
      limit: 1,
      lookback: "all",
      offset: 0,
    },
    extraHeaders,
  );

  return traces.length > 0;
}
