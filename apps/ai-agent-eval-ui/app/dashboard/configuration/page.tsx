import { Suspense } from "react";

import { ConfigurationWorkspace } from "@/components/configuration/ConfigurationWorkspace";

export default function ConfigurationPage() {
  return (
    <Suspense fallback={<p className="px-4 py-6 text-sm text-gray-500">Loading configuration…</p>}>
      <ConfigurationWorkspace />
    </Suspense>
  );
}
