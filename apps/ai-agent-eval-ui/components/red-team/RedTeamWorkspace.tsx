"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";

import { RedTeamAttackDashboard } from "@/components/red-team/dashboard/RedTeamAttackDashboard";
import type { RedTeamFocusRequest } from "@/components/red-team/dashboard/RedTeamAttackDashboard";
import { RedTeamCoverageHeatmap } from "@/components/red-team/coverage/RedTeamCoverageHeatmap";
import { RedTeamTrendView } from "@/components/red-team/trends/RedTeamTrendView";
import { RedTeamRunConfigForm } from "@/components/red-team/configure/RedTeamRunConfigForm";
import { fetchRedTeamRun, fetchRedTeamRuns, fetchRedTeamTaxonomy } from "@/lib/api/red-team-runs";
import type { DashboardRun, RedTeamTaxonomy, VulnerabilityCategory } from "@/types/red-team-dashboard";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type RedTeamWorkspaceProps = {
  projectId: string;
};

type WorkspaceTab = "live" | "coverage" | "trends" | "configure";

function mergeRun(prev: DashboardRun[], detail: DashboardRun): DashboardRun[] {
  const exists = prev.some((run) => run.id === detail.id);
  if (!exists) return [detail, ...prev];
  return prev.map((run) => (run.id === detail.id ? detail : run));
}

export function RedTeamWorkspace({ projectId }: RedTeamWorkspaceProps) {
  const [runs, setRuns] = useState<DashboardRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [taxonomy, setTaxonomy] = useState<RedTeamTaxonomy | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("live");
  const [focusRequest, setFocusRequest] = useState<RedTeamFocusRequest | null>(null);

  const hydrateRun = useCallback(async (runId: string) => {
    try {
      const detail = await fetchRedTeamRun(runId);
      setRuns((prev) => mergeRun(prev, detail));
    } catch {
      // List view still works without transcripts; ignore detail failures.
    }
  }, []);

  /** Returns the newest run's id, which the Live tab shows by default. */
  const loadRuns = useCallback(async (): Promise<string | undefined> => {
    try {
      const data = await fetchRedTeamRuns(projectId);
      setRuns((prev) => {
        // Preserve already-hydrated detail (messages) when list returns slim summaries.
        const detailById = new Map(
          prev
            .filter((run) =>
              run.scenarios.some((scenario) => (scenario.messages?.length ?? 0) > 0),
            )
            .map((run) => [run.id, run] as const),
        );
        return data.runs.map((run) => detailById.get(run.id) ?? run);
      });
      setError(null);
      return data.runs[0]?.id;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load runs");
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  // queued = created but SDK hasn't started turns yet; running = in progress.
  // Only poll while either is present — idle pages must not hammer the API.
  const hasLiveRun = runs.some(
    (run) => run.status === "running" || run.status === "queued",
  );

  const liveRunIds = useMemo(
    () =>
      runs
        .filter((run) => run.status === "running" || run.status === "queued")
        .map((run) => run.id),
    [runs],
  );

  // The list endpoint only returns summaries, so after a page load the newest run (the one
  // Live shows by default) has no conversations until its detail is fetched.
  useEffect(() => {
    void loadRuns().then((newestRunId) => {
      if (newestRunId) void hydrateRun(newestRunId);
    });
  }, [loadRuns, hydrateRun]);

  useEffect(() => {
    if (!hasLiveRun) return;
    const interval = window.setInterval(() => {
      void loadRuns();
      for (const runId of liveRunIds) {
        void hydrateRun(runId);
      }
    }, 2000);
    return () => window.clearInterval(interval);
  }, [loadRuns, hasLiveRun, liveRunIds, hydrateRun]);

  useEffect(() => {
    const runId = focusRequest?.runId;
    if (!runId) return;
    void hydrateRun(runId);
  }, [focusRequest?.runId, focusRequest?.token, hydrateRun]);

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
          <RedTeamAttackDashboard
            runs={runs}
            loading={loading}
            focusRequest={focusRequest}
            onRunActivated={(runId) => void hydrateRun(runId)}
          />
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
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
