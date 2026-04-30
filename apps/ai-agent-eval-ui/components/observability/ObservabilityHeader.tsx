import { Activity, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";

type ObservabilityHeaderProps = {
  projectName: string;
  streamName: string;
};

export function ObservabilityHeader({ projectName, streamName }: ObservabilityHeaderProps) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{projectName}</h1>
          <p className="text-sm font-medium text-gray-500">Observability Stream:</p>
          <p className="text-lg font-semibold text-gray-800">{streamName}</p>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <Button variant="outline" className="w-full sm:w-auto">
            <Activity className="mr-2 h-4 w-4" />
            Signals
          </Button>
          <Button variant="outline" className="w-full sm:w-auto">
            <SlidersHorizontal className="mr-2 h-4 w-4" />
            Configure Metrics
          </Button>
        </div>
      </div>
    </section>
  );
}
