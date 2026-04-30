import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ExperimentSummary } from "@/types/observability";

type ExperimentsCardProps = {
  experiments: ExperimentSummary[];
  loading?: boolean;
};

function StatusPill({ status }: { status: ExperimentSummary["status"] }) {
  const className =
    status === "completed"
      ? "bg-emerald-50 text-emerald-700"
      : status === "running"
        ? "bg-blue-50 text-blue-700"
        : "bg-red-50 text-red-700";

  return (
    <span className={`inline-flex rounded-md px-2 py-1 text-xs font-medium capitalize ${className}`}>
      {status}
    </span>
  );
}

export function ExperimentsCard({ experiments, loading = false }: ExperimentsCardProps) {
  return (
    <SectionCard
      title="Experiments"
      description="Run evaluation suites against datasets and track quality over time."
      action={<Button size="sm">Create Experiment</Button>}
      loading={loading}
    >
      {experiments.length === 0 ? (
        <EmptyState
          title="No experiments yet"
          description="Evaluate your AI agent using datasets and metrics."
          actions={
            <>
              <Button size="sm">Create Experiment</Button>
              <Button variant="outline" size="sm">
                View Docs
              </Button>
            </>
          }
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Model</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Score</TableHead>
              <TableHead>Traces</TableHead>
              <TableHead>Sessions</TableHead>
              <TableHead>Spans</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {experiments.map((experiment) => (
              <TableRow key={experiment.id}>
                <TableCell className="font-medium text-gray-900">{experiment.name}</TableCell>
                <TableCell>{experiment.model}</TableCell>
                <TableCell>
                  <StatusPill status={experiment.status} />
                </TableCell>
                <TableCell>{(experiment.score * 100).toFixed(0)}%</TableCell>
                <TableCell>{experiment.traces.toLocaleString()}</TableCell>
                <TableCell>{experiment.sessions.toLocaleString()}</TableCell>
                <TableCell>{experiment.spans.toLocaleString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}
