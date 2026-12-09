"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  Loader2,
  Play,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";

import { EviContextBridge } from "@/components/evi/EviContextBridge";
import { useOptionalEvi } from "@/components/evi/EviProvider";
import {
  getDiagnosticSettings,
  listDiagnosticIssues,
  listDiagnosticScans,
  reopenDiagnosticIssue,
  resolveDiagnosticIssue,
  runDiagnosticScan,
  updateDiagnosticSettings,
  type DiagnosticIssue,
  type DiagnosticScan,
  type DiagnosticSettings,
  type DiagnosticSeverity,
} from "@/lib/api/diagnostics";
import { cn } from "@/lib/utils";
import type { EviCurrentUIContext } from "@/types/evi";

function severityClass(severity: DiagnosticSeverity) {
  switch (severity) {
    case "critical":
      return "border-red-200 bg-red-50 text-red-800";
    case "high":
      return "border-orange-200 bg-orange-50 text-orange-800";
    case "medium":
      return "border-amber-200 bg-amber-50 text-amber-800";
    default:
      return "border-sky-200 bg-sky-50 text-sky-800";
  }
}

function formatDay(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function formatWhen(value: string) {
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export function DiagnosticsPageClient({ projectId }: { projectId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const evi = useOptionalEvi();
  const selectedIssueId = searchParams.get("issueId");
  const [statusFilter, setStatusFilter] = useState<"open" | "resolved" | "all">(
    "open",
  );
  const [settings, setSettings] = useState<DiagnosticSettings | null>(null);
  const [issues, setIssues] = useState<DiagnosticIssue[]>([]);
  const [scans, setScans] = useState<DiagnosticScan[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [scanning, setScanning] = useState(false);

  const selected = useMemo(
    () => issues.find((issue) => issue.id === selectedIssueId) ?? null,
    [issues, selectedIssueId],
  );

  const uiContext = useMemo<EviCurrentUIContext>(
    () => ({
      schema_version: "1.0",
      captured_at: new Date().toISOString(),
      route: selected ? "diagnostics.issue" : "diagnostics.list",
      project_id: projectId,
      focus: selected
        ? { type: "diagnostic_issue", id: selected.id }
        : undefined,
      diagnostic_context: selected
        ? { issue_id: selected.id, scan_id: scans[0]?.id }
        : { scan_id: scans[0]?.id },
      rendered_hints: {
        page_title: "Diagnostics",
        primary_label: selected?.title,
        error_preview: selected?.summary,
      },
    }),
    // Intentionally omit Date.now()-style churn: bridge only needs identity
    // when the selected issue / scan / project actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- captured_at is display metadata
    [projectId, scans[0]?.id, selected],
  );

  async function reload() {
    setLoadError(null);
    try {
      const [nextSettings, nextIssues, nextScans] = await Promise.all([
        getDiagnosticSettings(projectId),
        listDiagnosticIssues({
          projectId,
          status: statusFilter === "all" ? undefined : statusFilter,
        }),
        listDiagnosticScans(projectId),
      ]);
      setSettings(nextSettings);
      setIssues(nextIssues);
      setScans(nextScans);
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Failed to load diagnostics",
      );
    }
  }

  useEffect(() => {
    startTransition(() => {
      void reload();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when filter/project changes
  }, [projectId, statusFilter]);

  function selectIssue(issueId: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (issueId) params.set("issueId", issueId);
    else params.delete("issueId");
    const qs = params.toString();
    router.replace(
      `/dashboard/projects/${projectId}/diagnostics${qs ? `?${qs}` : ""}`,
    );
  }

  async function onRunScan() {
    setScanning(true);
    setActionError(null);
    try {
      const result = await runDiagnosticScan(projectId);
      setScans((prev) => [result.scan, ...prev]);
      await reload();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Scan failed",
      );
    } finally {
      setScanning(false);
    }
  }

  async function onToggleDaily(dailyEnabled: boolean) {
    setActionError(null);
    try {
      const next = await updateDiagnosticSettings({
        projectId,
        enabled: true,
        dailyEnabled,
      });
      setSettings(next);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Failed to update settings",
      );
    }
  }

  async function onResolveOrReopen() {
    if (!selected) return;
    setActionError(null);
    try {
      const next =
        selected.status === "open"
          ? await resolveDiagnosticIssue(selected.id)
          : await reopenDiagnosticIssue(selected.id);
      setIssues((prev) =>
        prev.map((issue) => (issue.id === next.id ? next : issue)),
      );
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Failed to update issue",
      );
    }
  }

  const lastScan = scans[0] ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6" data-test="diagnostics-page">
      <EviContextBridge context={uiContext} />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
            Observability
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-text-primary">
            Diagnostics
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            Recurring failures grouped by signature.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen((open) => !open)}
            className="inline-flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-sm text-text-secondary hover:bg-surface-muted"
            data-test="diagnostics-settings"
          >
            <Settings2 className="h-4 w-4" />
            Settings
          </button>
          <button
            type="button"
            onClick={() => void onRunScan()}
            disabled={scanning}
            className="inline-flex items-center gap-2 rounded-control bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            data-test="diagnostics-run"
          >
            {scanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            Run diagnostic
          </button>
        </div>
      </div>

      {settingsOpen ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-text-primary">
                Daily automated scan
              </h2>
              <p className="mt-1 text-xs text-text-secondary">
                Runs at 00:05 UTC when enabled. On-demand scans always work.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-sm text-text-primary">
              <input
                type="checkbox"
                checked={Boolean(settings?.dailyEnabled)}
                onChange={(event) => void onToggleDaily(event.target.checked)}
              />
              Enabled
            </label>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 text-xs text-text-secondary">
        <span>
          Last scan:{" "}
          {lastScan
            ? `${lastScan.status} · ran ${formatWhen(lastScan.createdAt)} · covered ${formatDay(lastScan.windowFrom)} → ${formatDay(lastScan.windowTo)} · ${lastScan.tracesScanned} traces`
            : "never"}
        </span>
        <div className="ml-auto flex items-center gap-1 rounded-lg border border-border bg-surface p-1">
          {(["open", "resolved", "all"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatusFilter(value)}
              className={cn(
                "rounded-md px-2.5 py-1 capitalize",
                statusFilter === value
                  ? "bg-accent text-white"
                  : "text-text-secondary hover:bg-surface-muted",
              )}
            >
              {value}
            </button>
          ))}
        </div>
      </div>

      {loadError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {loadError}
        </div>
      ) : null}
      {actionError ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {actionError}
        </div>
      ) : null}

      <div
        className={cn(
          "grid gap-4",
          selected && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]",
        )}
      >
        <div className="overflow-hidden rounded-xl border border-border bg-surface">
          {pending && issues.length === 0 ? (
            <div className="flex items-center gap-2 p-6 text-sm text-text-secondary">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading issues…
            </div>
          ) : issues.length === 0 ? (
            <div className="p-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-violet-50 text-violet-700">
                <Activity className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-lg font-medium text-text-primary">
                No diagnostic issues yet
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-text-secondary">
                Run a diagnostic to cluster recurring failures. The built-in
                scan looks at the last 24 hours and needs at least 2 matching
                failed traces.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border" data-test="diagnostics-issue-list">
              {issues.map((issue) => {
                const active = issue.id === selectedIssueId;
                return (
                  <li key={issue.id}>
                    <button
                      type="button"
                      onClick={() => selectIssue(issue.id)}
                      className={cn(
                        "flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-muted",
                        active && "bg-sky-50/60",
                      )}
                    >
                      <span
                        className={cn(
                          "w-16 shrink-0 rounded-full border px-2 py-0.5 text-center text-[10px] font-medium uppercase",
                          severityClass(issue.severity),
                        )}
                      >
                        {issue.severity}
                      </span>
                      <p className="min-w-0 flex-1 truncate text-sm text-text-primary">
                        {issue.title}
                      </p>
                      <span className="shrink-0 text-xs tabular-nums text-text-tertiary">
                        {formatDay(issue.firstSeenAt)} →{" "}
                        {formatDay(issue.lastSeenAt)} · {issue.occurrenceCount}×
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-border bg-surface">
          {!selected ? (
            <div className="p-6 text-sm text-text-secondary">
              Select an issue to see root cause, suggested fix, and sample
              traces.
            </div>
          ) : (
            <div className="space-y-6 p-6" data-test="diagnostics-issue-detail">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span
                    className={cn(
                      "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase",
                      severityClass(selected.severity),
                    )}
                  >
                    {selected.severity}
                  </span>
                  <h2 className="mt-2 text-lg font-semibold text-text-primary">
                    {selected.title}
                  </h2>
                  <p className="mt-1 font-mono text-[11px] text-text-tertiary">
                    {selected.failureMode} · {selected.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectIssue(null)}
                  className="rounded p-1 text-text-tertiary hover:bg-surface-muted"
                  aria-label="Close issue"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <p className="text-xs text-text-secondary">
                {selected.occurrenceCount}× across {selected.affectedSessions}{" "}
                sessions · {formatWhen(selected.firstSeenAt)} →{" "}
                {formatWhen(selected.lastSeenAt)}
              </p>

              <section>
                <h3 className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
                  Summary
                </h3>
                <p className="mt-1 text-sm leading-6 text-text-primary">
                  {selected.summary}
                </p>
              </section>
              <section>
                <h3 className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
                  Likely root cause
                </h3>
                <p className="mt-1 text-sm leading-6 text-text-primary">
                  {selected.rootCause}
                </p>
              </section>
              <section>
                <h3 className="text-xs font-medium uppercase tracking-wide text-text-tertiary">
                  Suggested next steps
                </h3>
                <p className="mt-1 text-sm leading-6 text-text-primary">
                  {selected.suggestedFix}
                </p>
              </section>

              <section>
                <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-tertiary">
                  Affected traces
                </h3>
                <div className="flex flex-wrap gap-2">
                  {selected.sampleTraceIds.slice(0, 5).map((traceId) => (
                    <Link
                      key={traceId}
                      href={`/dashboard/projects/${projectId}/traces/${traceId}`}
                      className="rounded border border-border bg-surface-muted px-2 py-1 font-mono text-[11px] text-sky-700 hover:bg-sky-50"
                    >
                      {traceId.slice(0, 8)}
                    </Link>
                  ))}
                </div>
              </section>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    evi?.openEvi({
                      seedMessage: `Explain diagnostic issue ${selected.id}: ${selected.title}. Use get_diagnostic_issue and dig into sample traces.`,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-sm text-text-primary hover:bg-violet-50"
                >
                  <Sparkles className="h-4 w-4 text-violet-700" />
                  Ask Evi
                </button>
                <button
                  type="button"
                  onClick={() => void onResolveOrReopen()}
                  className="rounded-control border border-border bg-surface px-3 py-2 text-sm text-text-secondary hover:bg-surface-muted"
                >
                  {selected.status === "open" ? "Resolve" : "Reopen"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
