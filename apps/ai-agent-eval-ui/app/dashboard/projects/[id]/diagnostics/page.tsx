import { Suspense } from "react";

import { DiagnosticsPageClient } from "@/components/diagnostics/DiagnosticsPageClient";

type DiagnosticsPageProps = {
  params: {
    id: string;
  };
};

export default function DiagnosticsPage({ params }: DiagnosticsPageProps) {
  return (
    <Suspense
      fallback={
        <div className="p-6 text-sm text-text-secondary">Loading diagnostics…</div>
      }
    >
      <DiagnosticsPageClient projectId={params.id} />
    </Suspense>
  );
}
