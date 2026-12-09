"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";

import { SetupWorkspace } from "@/components/setup/SetupWorkspace";

export default function ProjectSetupPage() {
  const params = useParams<{ id: string }>();
  const projectId = typeof params.id === "string" ? params.id : "";

  if (!projectId) {
    return (
      <div className="p-6 text-sm text-red-700">Missing project id.</div>
    );
  }

  return (
    <Suspense fallback={<div className="p-6 text-sm text-gray-500">Loading setup…</div>}>
      <SetupWorkspace projectId={projectId} />
    </Suspense>
  );
}
