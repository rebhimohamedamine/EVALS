"use client";

import Link from "next/link";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  Cpu,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { cn } from "@/lib/utils";

export type ProgressJobStatus = "waiting" | "running" | "done" | "error";

export type ProgressJobInput = {
  entityId: string;
  metrics: string[];
  displayLabel?: string;
  detail?: string;
};

export type ProgressBatch = {
  batchId: string;
  jobIds: Record<string, string>;
};

type ProgressJob = {
  id: string;
  batchId: string;
  entityId: string;
  metrics: string[];
  status: ProgressJobStatus;
  startedAt: number;
  finishedAt?: number;
  error?: string;
  displayLabel?: string;
  detail?: string;
  activeTitle: string;
  successTitle: string;
  errorTitle: string;
  resultsHref?: string;
};

type ProgressJobsContextValue = {
  enqueueJobs: (input: {
    jobs: ProgressJobInput[];
    resultsHref?: string;
    retry?: () => void;
    activeTitle?: string;
    successTitle?: string;
    errorTitle?: string;
  }) => ProgressBatch;
  startOperation: (input: {
    title: string;
    label?: string;
    detail?: string;
    dedupeKey?: string;
  }) => string;
  finishOperation: (jobId: string) => void;
  failOperation: (jobId: string, error?: string) => void;
  setJobStatus: (
    jobId: string,
    status: ProgressJobStatus,
    options?: { error?: string },
  ) => void;
  setBatchStatus: (
    batchId: string,
    status: ProgressJobStatus,
    options?: { error?: string },
  ) => void;
  isBatchCancelled: (batchId: string) => boolean;
};

const STORAGE_KEY = "evals-progress-jobs";
const ProgressJobsContext = createContext<ProgressJobsContextValue | null>(null);

function compactId(value: string) {
  return value.length > 13 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function formatMetricNames(metrics: string[]) {
  return metrics
    .map((metric) => metric.replaceAll("_", " "))
    .join(", ");
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

function JobStatusIcon({ status }: { status: ProgressJobStatus }) {
  if (status === "running") {
    return (
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-violet-50 text-[#534AB7]">
        <RefreshCw className="h-3 w-3 animate-spin" />
      </span>
    );
  }
  if (status === "done") {
    return (
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-teal-50 text-teal-600">
        <Check className="h-3 w-3" />
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-red-50 text-red-600">
        <X className="h-3 w-3" />
      </span>
    );
  }
  return (
    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-50 text-gray-400">
      <Clock3 className="h-3 w-3" />
    </span>
  );
}

export function ProgressJobsProvider({ children }: { children: React.ReactNode }) {
  const [jobs, setJobs] = useState<ProgressJob[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [closing, setClosing] = useState(false);
  const [interacted, setInteracted] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const cancelledBatches = useRef(new Set<string>());
  const retryCallbacks = useRef(new Map<string, () => void>());
  const activeOperationJobs = useRef(new Map<string, string>());
  const operationKeysByJob = useRef(new Map<string, string>());
  const operationRefCounts = useRef(new Map<string, number>());
  const operationFinishTimers = useRef(new Map<string, number>());

  useEffect(() => {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (!stored) return;
    try {
      const parsed = JSON.parse(stored) as { jobs?: ProgressJob[] };
      if (Array.isArray(parsed.jobs)) {
        setJobs(
          parsed.jobs.map((job) =>
            job.status === "waiting" || job.status === "running"
              ? {
                  ...job,
                  status: "error",
                  error: "Interrupted by page reload.",
                  finishedAt: Date.now(),
                }
              : job,
          ),
        );
      }
    } catch {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  }, []);

  useEffect(() => {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ jobs }));
  }, [jobs]);

  const activeJobs = jobs.filter((job) => job.status === "waiting" || job.status === "running");
  const finishedJobs = jobs.filter((job) => job.status === "done" || job.status === "error");
  const errorJobs = jobs.filter((job) => job.status === "error");
  const allFinished = jobs.length > 0 && activeJobs.length === 0;
  const allSuccessful = allFinished && errorJobs.length === 0;
  const percentage = jobs.length === 0 ? 0 : Math.round((finishedJobs.length / jobs.length) * 100);
  const totalElapsed =
    jobs.length === 0
      ? 0
      : Math.max(...jobs.map((job) => job.finishedAt ?? now)) -
        Math.min(...jobs.map((job) => job.startedAt));

  useEffect(() => {
    if (activeJobs.length === 0) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeJobs.length]);

  const dismiss = useCallback(() => {
    setClosing(true);
    window.setTimeout(() => {
      setJobs([]);
      setClosing(false);
      setCollapsed(false);
      setInteracted(false);
      retryCallbacks.current.clear();
      activeOperationJobs.current.clear();
      operationKeysByJob.current.clear();
      operationRefCounts.current.clear();
      operationFinishTimers.current.forEach((timer) =>
        window.clearTimeout(timer),
      );
      operationFinishTimers.current.clear();
      window.sessionStorage.removeItem(STORAGE_KEY);
    }, 200);
  }, []);

  useEffect(() => {
    if (!allSuccessful || interacted) return;
    const timer = window.setTimeout(dismiss, 4000);
    return () => window.clearTimeout(timer);
  }, [allSuccessful, dismiss, interacted]);

  const enqueueJobs = useCallback(
    (input: {
      jobs: ProgressJobInput[];
      resultsHref?: string;
      retry?: () => void;
      activeTitle?: string;
      successTitle?: string;
      errorTitle?: string;
    }) => {
      const batchId = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const startedAt = Date.now();
      const jobIds: Record<string, string> = {};
      const nextJobs = input.jobs.map((job) => {
        const id = `${batchId}:${job.entityId}`;
        jobIds[job.entityId] = id;
        return {
          id,
          batchId,
          entityId: job.entityId,
          metrics: job.metrics,
          displayLabel: job.displayLabel,
          detail: job.detail,
          status: "waiting" as const,
          startedAt,
          activeTitle: input.activeTitle ?? "Computing metrics",
          successTitle: input.successTitle ?? "Metrics computed",
          errorTitle: input.errorTitle ?? "Completed with errors",
          resultsHref: input.resultsHref,
        };
      });
      cancelledBatches.current.delete(batchId);
      if (input.retry) retryCallbacks.current.set(batchId, input.retry);
      setJobs((current) => [...current, ...nextJobs]);
      setClosing(false);
      setCollapsed(false);
      return { batchId, jobIds };
    },
    [],
  );

  const setJobStatus = useCallback(
    (jobId: string, status: ProgressJobStatus, options?: { error?: string }) => {
      setJobs((current) =>
        current.map((job) =>
          job.id === jobId
            ? {
                ...job,
                status,
                error: options?.error,
                finishedAt: status === "done" || status === "error" ? Date.now() : undefined,
              }
            : job,
        ),
      );
    },
    [],
  );

  const setBatchStatus = useCallback(
    (batchId: string, status: ProgressJobStatus, options?: { error?: string }) => {
      setJobs((current) =>
        current.map((job) =>
          job.batchId === batchId &&
          (job.status === "waiting" || job.status === "running")
            ? {
                ...job,
                status,
                error: options?.error,
                finishedAt: status === "done" || status === "error" ? Date.now() : undefined,
              }
            : job,
        ),
      );
    },
    [],
  );

  const startOperation = useCallback(
    (input: {
      title: string;
      label?: string;
      detail?: string;
      dedupeKey?: string;
    }) => {
      const operationKey =
        input.dedupeKey ??
        [input.title, input.label ?? "", input.detail ?? ""]
          .join(":")
          .toLowerCase();
      const activeJobId = activeOperationJobs.current.get(operationKey);
      if (activeJobId) {
        const finishTimer = operationFinishTimers.current.get(activeJobId);
        if (finishTimer) {
          window.clearTimeout(finishTimer);
          operationFinishTimers.current.delete(activeJobId);
        }
        operationRefCounts.current.set(
          activeJobId,
          (operationRefCounts.current.get(activeJobId) ?? 0) + 1,
        );
        return activeJobId;
      }

      const operationId = `operation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const { jobIds } = enqueueJobs({
        jobs: [
          {
            entityId: operationId,
            displayLabel: input.label ?? input.title.replace(/^Loading\s+/i, ""),
            detail: input.detail,
            metrics: [],
          },
        ],
        activeTitle: input.title,
        successTitle: input.title.replace(/^Loading/i, "Loaded"),
        errorTitle: input.title.replace(/^Loading/i, "Could not load"),
      });
      const jobId = jobIds[operationId];
      activeOperationJobs.current.set(operationKey, jobId);
      operationKeysByJob.current.set(jobId, operationKey);
      operationRefCounts.current.set(jobId, 1);
      setJobStatus(jobId, "running");
      return jobId;
    },
    [enqueueJobs, setJobStatus],
  );

  const clearOperationKey = useCallback((jobId: string) => {
    const key = operationKeysByJob.current.get(jobId);
    if (!key) return;
    const finishTimer = operationFinishTimers.current.get(jobId);
    if (finishTimer) window.clearTimeout(finishTimer);
    activeOperationJobs.current.delete(key);
    operationKeysByJob.current.delete(jobId);
    operationRefCounts.current.delete(jobId);
    operationFinishTimers.current.delete(jobId);
  }, []);

  const finishOperation = useCallback(
    (jobId: string) => {
      const nextCount = Math.max(
        0,
        (operationRefCounts.current.get(jobId) ?? 1) - 1,
      );
      operationRefCounts.current.set(jobId, nextCount);
      if (nextCount > 0 || operationFinishTimers.current.has(jobId)) return;

      const timer = window.setTimeout(() => {
        if ((operationRefCounts.current.get(jobId) ?? 0) > 0) return;
        clearOperationKey(jobId);
        setJobStatus(jobId, "done");
      }, 50);
      operationFinishTimers.current.set(jobId, timer);
    },
    [clearOperationKey, setJobStatus],
  );

  const failOperation = useCallback(
    (jobId: string, error?: string) => {
      clearOperationKey(jobId);
      setJobStatus(jobId, "error", { error });
    },
    [clearOperationKey, setJobStatus],
  );

  const value = useMemo<ProgressJobsContextValue>(
    () => ({
      enqueueJobs,
      setJobStatus,
      setBatchStatus,
      startOperation,
      finishOperation,
      failOperation,
      isBatchCancelled: (batchId) => cancelledBatches.current.has(batchId),
    }),
    [
      enqueueJobs,
      failOperation,
      finishOperation,
      setBatchStatus,
      setJobStatus,
      startOperation,
    ],
  );

  const titleSource = activeJobs.length > 0 ? activeJobs : errorJobs.length > 0 ? errorJobs : jobs;
  const titleKey =
    activeJobs.length > 0
      ? "activeTitle"
      : errorJobs.length > 0
        ? "errorTitle"
        : "successTitle";
  const titles = [...new Set(titleSource.map((job) => job[titleKey]))];
  const title =
    titles.length === 1
      ? titles[0]
      : activeJobs.length > 0
        ? "Working"
        : errorJobs.length > 0
          ? "Completed with errors"
          : "Completed";
  const resultsHref = [...jobs].reverse().find((job) => job.resultsHref)?.resultsHref;
  const HeaderIcon =
    activeJobs.length > 0 ? Cpu : errorJobs.length > 0 ? AlertTriangle : CheckCircle2;

  function cancelActive() {
    const activeBatchIds = new Set(activeJobs.map((job) => job.batchId));
    activeBatchIds.forEach((batchId) => cancelledBatches.current.add(batchId));
    setJobs((current) =>
      current.map((job) =>
        activeBatchIds.has(job.batchId) &&
        (job.status === "waiting" || job.status === "running")
          ? {
              ...job,
              status: "error",
              error: "Cancelled",
              finishedAt: Date.now(),
            }
          : job,
      ),
    );
  }

  function retryFailed() {
    const failedBatchIds = [...new Set(errorJobs.map((job) => job.batchId))];
    const callbacks = failedBatchIds
      .map((batchId) => retryCallbacks.current.get(batchId))
      .filter((callback): callback is () => void => Boolean(callback));
    if (callbacks.length === 0) return;
    setJobs((current) => current.filter((job) => !failedBatchIds.includes(job.batchId)));
    callbacks.forEach((callback) => callback());
  }

  return (
    <ProgressJobsContext.Provider value={value}>
      {children}
      {jobs.length > 0 ? (
        <aside
          className={cn(
            "fixed bottom-5 right-5 z-[80] w-[320px] overflow-hidden rounded-lg border border-gray-200/80 bg-white transition duration-200 ease-in",
            closing && "translate-x-[340px] opacity-0",
          )}
          onMouseEnter={() => setInteracted(true)}
          onClick={() => setInteracted(true)}
        >
          <div
            className="flex h-11 cursor-pointer items-center gap-2 border-b border-gray-200/60 px-3"
            onClick={() => setCollapsed((current) => !current)}
          >
            <HeaderIcon
              className={cn(
                "h-4 w-4 shrink-0",
                activeJobs.length > 0
                  ? "text-[#534AB7]"
                  : errorJobs.length > 0
                    ? "text-amber-600"
                    : "text-teal-600",
              )}
            />
            <span className="shrink-0 text-[13px] font-medium text-gray-900">{title}</span>
            {collapsed ? (
              <>
                <span className="ml-auto h-[3px] min-w-10 flex-1 overflow-hidden rounded-full bg-gray-100">
                  <span
                    className={cn(
                      "block h-full rounded-full transition-[width]",
                      errorJobs.length > 0
                        ? "bg-amber-500"
                        : allSuccessful
                          ? "bg-teal-500"
                          : "bg-[#534AB7]",
                    )}
                    style={{ width: `${percentage}%` }}
                  />
                </span>
                <span className="text-[11px] text-gray-500">
                  {finishedJobs.length}/{jobs.length}
                </span>
              </>
            ) : (
              <span className="ml-auto" />
            )}
            {allFinished ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  dismiss();
                }}
                className="flex h-5 w-5 items-center justify-center text-gray-400 hover:text-gray-900"
                aria-label="Close progress panel"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {!collapsed ? (
            <>
              <div className={cn("overflow-y-auto", jobs.length > 5 && "max-h-60")}>
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex h-10 items-center gap-2 border-b border-gray-200/50 px-3.5"
                  >
                    <JobStatusIcon status={job.status} />
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          "truncate text-[13px] text-gray-800",
                          !job.displayLabel && "font-mono",
                        )}
                        title={job.displayLabel ?? job.entityId}
                      >
                        {job.displayLabel ?? compactId(job.entityId)}
                      </p>
                      {job.detail || job.metrics.length > 0 ? (
                        <p className="truncate text-[11px] text-gray-500">
                          {job.detail ?? formatMetricNames(job.metrics)}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[11px] text-gray-400">
                      {formatElapsed((job.finishedAt ?? now) - job.startedAt)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="px-3 py-2.5">
                <div className="h-[3px] overflow-hidden rounded-full bg-gray-100">
                  <div
                    className={cn(
                      "h-full rounded-full transition-[width]",
                      errorJobs.length > 0
                        ? "bg-amber-500"
                        : allSuccessful
                          ? "bg-teal-500"
                          : "bg-[#534AB7]",
                    )}
                    style={{ width: `${percentage}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs">
                  <span className="text-gray-500">
                    {finishedJobs.length} of {jobs.length} completed
                  </span>
                  <span className="text-[#534AB7]">{percentage}%</span>
                </div>
              </div>

              <footer className="flex h-9 items-center border-t border-gray-200/60 px-3">
                {activeJobs.length > 0 ? (
                  <button
                    type="button"
                    onClick={cancelActive}
                    className="ml-auto text-xs text-gray-500 hover:text-gray-900"
                  >
                    Cancel
                  </button>
                ) : errorJobs.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={retryFailed}
                      disabled={errorJobs.every(
                        (job) => !retryCallbacks.current.has(job.batchId),
                      )}
                      className="text-xs text-red-600 disabled:opacity-40"
                    >
                      Retry failed
                    </button>
                    {resultsHref ? (
                      <Link href={resultsHref} className="ml-auto text-xs text-[#534AB7]">
                        View results →
                      </Link>
                    ) : null}
                  </>
                ) : (
                  <>
                    {resultsHref ? (
                      <Link href={resultsHref} className="text-xs text-[#534AB7]">
                        View results →
                      </Link>
                    ) : null}
                    <span className="ml-auto text-xs text-gray-500">
                      {formatElapsed(totalElapsed)}
                    </span>
                  </>
                )}
              </footer>
            </>
          ) : null}
        </aside>
      ) : null}
    </ProgressJobsContext.Provider>
  );
}

export function useProgressJobs() {
  const context = useContext(ProgressJobsContext);
  if (!context) {
    throw new Error("useProgressJobs must be used within ProgressJobsProvider.");
  }
  return context;
}
