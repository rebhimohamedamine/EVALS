"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { RedTeamAttackDashboard } from "@/components/red-team/dashboard/RedTeamAttackDashboard";
import { fetchRedTeamRuns } from "@/lib/api/red-team-runs";
import type { DashboardRun } from "@/types/red-team-dashboard";
import { Button } from "@/components/ui/button";

type RedTeamWorkspaceProps = {
  projectId: string;
};

export function RedTeamWorkspace({ projectId }: RedTeamWorkspaceProps) {
  const [runs, setRuns] = useState<DashboardRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    try {
      const data = await fetchRedTeamRuns();
      setRuns(data.runs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load runs");
    } finally {
      setLoading(false);
    }
  }, []);

  const hasLiveRun = runs.some((run) => run.status === "running");

  useEffect(() => {
    void loadRuns();
    const intervalMs = hasLiveRun ? 2000 : 8000;
    const interval = window.setInterval(() => {
      void loadRuns();
    }, intervalMs);
    return () => window.clearInterval(interval);
  }, [loadRuns, hasLiveRun]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Red Team</h1>
          <p className="text-sm text-gray-600">
            Live attack runs for project {projectId}
            {hasLiveRun ? " · updating every 2s" : ""}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadRuns()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Refresh
        </Button>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      ) : null}

      <RedTeamAttackDashboard runs={runs} loading={loading} />
    </div>
  );
}
