import { withAuthHeaders } from "@/lib/api/auth-headers";

const DEFAULT_API_BASE_URL = "http://localhost:4097";

export type MetricCalibrationEntry = {
  metricName: string;
  level: "span" | "trace" | "session";
  feedbackTotal: number;
  agree: number;
  disagree: number;
  agreementRate: number | null;
  readyForRetune: boolean;
  activeVersion: {
    id: string;
    version: number;
    activatedAt?: string | null;
  } | null;
  draftCount: number;
  latestRecalculationStatus?:
    | "pending"
    | "running"
    | "completed"
    | "failed"
    | "partial"
    | null;
};

export type MetricCalibrationDetail = MetricCalibrationEntry & {
  versionStats: Array<{
    versionId: string | null;
    version: number | null;
    status: "draft" | "active" | "archived" | null;
    agree: number;
    disagree: number;
    agreementRate: number | null;
  }>;
  topDisagreements: Array<{
    id: string;
    qualitativeFeedback: string;
    automatedScore?: number | null;
    suggestedScore?: number | null;
    createdAt: string;
  }>;
  versions: Array<{
    id: string;
    version: number;
    status: "draft" | "active" | "archived";
    feedbackCount: number;
    parentVersionId?: string | null;
    createdAt: string;
    activatedAt?: string | null;
  }>;
};

function getApiBaseUrl() {
  const configured = process.env.NEXT_PUBLIC_EVALS_API_BASE_URL?.trim();
  return (configured && configured.length > 0 ? configured : DEFAULT_API_BASE_URL).replace(
    /\/+$/,
    "",
  );
}

function buildApiUrl(path: string, query?: Record<string, string | undefined>) {
  const url = new URL(path, `${getApiBaseUrl()}/`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value) url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

async function fetchCalibrationJson<T>(path: string): Promise<T> {
  const response = await fetch(buildApiUrl(path), {
    cache: "no-store",
    headers: withAuthHeaders({
      "x-user-id": "local-user",
      "x-user-role": "admin",
    }),
  });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(`Metric calibration API failed (${response.status}): ${message}`);
  }
  return (await response.json()) as T;
}

export async function fetchMetricCalibrationDashboard(projectId: string) {
  const payload = await fetchCalibrationJson<{ metrics: MetricCalibrationEntry[] }>(
    `/metrics/calibration/dashboard?projectId=${encodeURIComponent(projectId)}`,
  );
  return payload.metrics;
}

export async function fetchMetricCalibrationDetail(params: {
  projectId: string;
  metricName: string;
}) {
  const payload = await fetchCalibrationJson<{ calibration: MetricCalibrationDetail }>(
    `/metrics/calibration/${encodeURIComponent(params.metricName)}?projectId=${encodeURIComponent(params.projectId)}`,
  );
  return payload.calibration;
}
