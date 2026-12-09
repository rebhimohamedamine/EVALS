"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, CheckCircle2, Radio } from "lucide-react";

import { hasAnyTracesForProject } from "@/lib/setup/has-project-traces";

type WaitingForTracesChipProps = {
  projectId: string;
  pollMs?: number;
};

type ChipState =
  | { status: "checking" }
  | { status: "waiting" }
  | { status: "already-live" }
  | { status: "received" }
  | { status: "error"; message: string };

export function WaitingForTracesChip({ projectId, pollMs = 3000 }: WaitingForTracesChipProps) {
  const [state, setState] = useState<ChipState>({ status: "checking" });
  const armedForNewTraceRef = useRef(false);
  const finishedRef = useRef(false);
  const observabilityHref = `/dashboard/projects/${encodeURIComponent(projectId)}/observability/all-traces`;

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | undefined;

    finishedRef.current = false;
    armedForNewTraceRef.current = false;
    setState({ status: "checking" });

    async function baseline() {
      try {
        const found = await hasAnyTracesForProject(projectId);
        if (cancelled) return;
        if (found) {
          setState({ status: "already-live" });
          return;
        }
        armedForNewTraceRef.current = true;
        setState({ status: "waiting" });
        pollTimer = window.setInterval(() => void pollForNew(), pollMs);
      } catch (err) {
        if (cancelled) return;
        setState({
          status: "error",
          message: err instanceof Error ? err.message : "Could not check for traces",
        });
      }
    }

    async function pollForNew() {
      if (!armedForNewTraceRef.current || finishedRef.current || cancelled) return;
      try {
        const found = await hasAnyTracesForProject(projectId);
        if (cancelled || !found) return;
        finishedRef.current = true;
        setState({ status: "received" });
      } catch (err) {
        if (cancelled) return;
        setState({
          status: "error",
          message: err instanceof Error ? err.message : "Could not check for traces",
        });
      }
    }

    void baseline();

    return () => {
      cancelled = true;
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [projectId, pollMs]);

  if (state.status === "checking") {
    return (
      <div
        className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 shadow-lg"
        data-test="waiting-for-traces-checking"
      >
        <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
        <span className="text-[13px] text-gray-600">Checking for existing traces…</span>
      </div>
    );
  }

  if (state.status === "already-live") {
    return (
      <div
        className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-gray-200 bg-white px-4 py-2 shadow-lg"
        data-test="waiting-for-traces-already-live"
      >
        <Radio className="h-4 w-4 text-emerald-600" />
        <span className="text-[13px] text-gray-700">This project already has traces</span>
        <Link
          href={observabilityHref}
          className="text-[13px] font-semibold text-[#1F4B4A] hover:underline"
        >
          Open logs
        </Link>
      </div>
    );
  }

  if (state.status === "received") {
    return (
      <div
        className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-emerald-200 bg-white px-4 py-2 shadow-lg"
        data-test="waiting-for-traces-received"
      >
        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
        <span className="text-[13px] font-medium text-gray-900">New trace received</span>
        <Link
          href={observabilityHref}
          className="text-[13px] font-semibold text-[#1F4B4A] hover:underline"
        >
          Open logs
        </Link>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-full border border-red-200 bg-white px-4 py-2 text-[13px] text-red-700 shadow-lg">
        {state.message}
      </div>
    );
  }

  return (
    <div
      className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 shadow-lg"
      data-test="waiting-for-traces"
    >
      <Loader2 className="h-4 w-4 animate-spin text-[#1F4B4A]" />
      <span className="text-[13px] text-gray-700">Waiting to receive traces…</span>
    </div>
  );
}
