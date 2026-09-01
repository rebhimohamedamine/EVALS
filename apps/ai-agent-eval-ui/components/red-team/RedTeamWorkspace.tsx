"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";

import { RedTeamAttackDashboard } from "@/components/red-team/dashboard/RedTeamAttackDashboard";
import type { RedTeamFocusRequest } from "@/components/red-team/dashboard/RedTeamAttackDashboard";
import { RedTeamCoverageHeatmap } from "@/components/red-team/coverage/RedTeamCoverageHeatmap";
import { RedTeamTrendView } from "@/components/red-team/trends/RedTeamTrendView";
import { RedTeamRunConfigForm } from "@/components/red-team/configure/RedTeamRunConfigForm";
import { fetchRedTeamRuns, fetchRedTeamTaxonomy } from "@/lib/api/red-team-runs";
import type { DashboardRun, RedTeamTaxonomy, VulnerabilityCategory } from "@/types/red-team-dashboard";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type RedTeamWorkspaceProps = {
  projectId: string;
};

type WorkspaceTab = "live" | "coverage" | "trends" | "configure";

export function RedTeamWorkspace({ projectId }: RedTeamWorkspaceProps) {
  const [runs, setRuns] = useState<DashboardRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [taxonomy, setTaxonomy] = useState<RedTeamTaxonomy | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("live");
  const [focusRequest, setFocusRequest] = useState<RedTeamFocusRequest | null>(null);

  const loadRuns = useCallback(async () => {
    try {
      const data = await fetchRedTeamRuns(projectId);
      setRuns(data.runs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load runs");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  // queued = created but SDK hasn't started turns yet; running = in progress.
  // Only poll while either is present — idle pages must not hammer the API.
  const hasLiveRun = runs.some(
    (run) => run.status === "running" || run.status === "queued",
  );

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!hasLiveRun) return;
    const interval = window.setInterval(() => {
      void loadRuns();
    }, 2000);
    return () => window.clearInterval(interval);
  }, [loadRuns, hasLiveRun]);

  useEffect(() => {
    let cancelled = false;
    fetchRedTeamTaxonomy()
      .then((data) => {
        if (!cancelled) setTaxonomy(data);
      })
      .catch(() => {
        // Coverage/Configure tabs degrade to an empty state without taxonomy metadata; not
        // worth surfacing a top-level error banner for secondary views.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const categories = useMemo<VulnerabilityCategory[]>(
    () => Array.from(new Set((taxonomy?.vulnerabilities ?? []).map((v) => v.category))),
    [taxonomy],
  );

  const handleSelectScenario = useCallback((runId: string, scenarioId: string) => {
    setActiveTab("live");
    setFocusRequest((prev) => ({ runId, scenarioId, token: (prev?.token ?? 0) + 1 }));
  }, []);

  const handleRunCreated = useCallback((run: DashboardRun) => {
    // Insert optimistically instead of waiting on the next poll — a freshly created run's id
    // won't be in `runs` yet, so a focusRequest fired before the refetch lands would silently
    // no-op (RedTeamAttackDashboard only honors a focus target it can find in `runs`).
    setRuns((prev) => [run, ...prev.filter((existing) => existing.id !== run.id)]);
    setActiveTab("live");
    const firstScenarioId = run.scenarios[0]?.id;
    if (firstScenarioId) {
      setFocusRequest((prev) => ({ runId: run.id, scenarioId: firstScenarioId, token: (prev?.token ?? 0) + 1 }));
    }
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Red Team</h1>
          <p className="text-sm text-gray-600">
            Attack runs for project {projectId}
            {hasLiveRun ? " · live · updating every 2s" : ""}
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

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as WorkspaceTab)}>
        <TabsList>
          <TabsTrigger value="live">Live</TabsTrigger>
          <TabsTrigger value="coverage">Coverage</TabsTrigger>
          <TabsTrigger value="trends">Trends</TabsTrigger>
          <TabsTrigger value="configure">New Run</TabsTrigger>
        </TabsList>

        <TabsContent value="live">
          <RedTeamAttackDashboard runs={runs} loading={loading} focusRequest={focusRequest} />
        </TabsContent>

        <TabsContent value="coverage">
          <RedTeamCoverageHeatmap
            runs={runs}
            vulnerabilities={taxonomy?.vulnerabilities ?? []}
            attackMethods={taxonomy?.attackMethods ?? []}
            loading={loading || !taxonomy}
            onSelectScenario={handleSelectScenario}
          />
        </TabsContent>

        <TabsContent value="trends">
          <RedTeamTrendView runs={runs} categories={categories} loading={loading || !taxonomy} />
        </TabsContent>

        <TabsContent value="configure">
          <RedTeamRunConfigForm
            projectId={projectId}
            vulnerabilities={taxonomy?.vulnerabilities ?? []}
            attackMethods={taxonomy?.attackMethods ?? []}
            loading={!taxonomy}
            onCreated={handleRunCreated}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
