"use client";

import { useEffect } from "react";

import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { PageLoadingSkeleton } from "@/components/progress/PageLoadingSkeleton";

export function RouteLoadingProgress({
  title,
  label,
  variant = "table",
}: {
  title: string;
  label: string;
  variant?: "table" | "list";
}) {
  const { finishOperation, startOperation } = useProgressJobs();

  useEffect(() => {
    const operationId = startOperation({
      title,
      label,
      dedupeKey: `route:${title}:${label}`.toLowerCase(),
    });
    return () => finishOperation(operationId);
  }, [finishOperation, label, startOperation, title]);

  return <PageLoadingSkeleton variant={variant} />;
}
