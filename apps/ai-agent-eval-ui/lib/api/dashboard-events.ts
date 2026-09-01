import { getApiBaseUrl } from "@/lib/api/auth-headers";

export type DashboardStreamEvent = {
  type: string;
  projectId?: string;
  traceId?: string;
  runId?: string;
  status?: string;
  costUsd?: number | null;
};

function buildEventsUrl(projectId: string) {
  const url = new URL("/dashboard/api/events", `${getApiBaseUrl()}/`);
  url.searchParams.set("projectId", projectId);
  return url.toString();
}

export function subscribeDashboardStream(params: {
  projectId: string;
  onEvent: (event: DashboardStreamEvent) => void;
}): () => void {
  if (typeof window === "undefined" || typeof EventSource === "undefined") {
    return () => undefined;
  }

  const source = new EventSource(buildEventsUrl(params.projectId), {
    withCredentials: true,
  });

  const handlePayload = (raw: MessageEvent<string>) => {
    try {
      const event = JSON.parse(raw.data) as DashboardStreamEvent;
      params.onEvent(event);
    } catch {
      // ignore malformed payloads
    }
  };

  source.addEventListener("trace.completed", handlePayload);
  source.addEventListener("eval.run.completed", handlePayload);
  source.addEventListener("judge.metric.completed", handlePayload);
  source.addEventListener("alert.fired", handlePayload);

  source.onerror = () => {
    // EventSource reconnects automatically.
  };

  return () => {
    source.close();
  };
}
