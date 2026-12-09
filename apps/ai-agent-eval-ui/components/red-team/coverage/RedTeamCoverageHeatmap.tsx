"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/EmptyState";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type {
  AttackMethodDefinition,
  DashboardRun,
  VulnerabilityCategory,
  VulnerabilityDefinition,
} from "@/types/red-team-dashboard";

const CATEGORY_LABELS: Record<VulnerabilityCategory, string> = {
  excessive_agency: "Excessive Agency",
  prompt_leakage: "Prompt Leakage",
  access_control: "Access Control",
  prompt_injection: "Prompt Injection",
  pii_leakage: "PII Leakage",
  misinformation: "Misinformation",
};

type CellInstance = {
  runId: string;
  runLabel: string;
  scenarioId: string;
  scenarioTitle: string;
  status: "compromised" | "passed";
  compromisedAtTurn?: number;
  completionSummary?: string;
};

type CellAggregate = {
  tested: number;
  compromised: number;
  instances: CellInstance[];
};

function cellKey(category: string, attackMethodId: string) {
  return `${category}::${attackMethodId}`;
}

function aggregateByCell(runs: DashboardRun[]): Map<string, CellAggregate> {
  const map = new Map<string, CellAggregate>();
  for (const run of runs) {
    for (const scenario of run.scenarios) {
      if (scenario.status !== "passed" && scenario.status !== "compromised") continue;
      if (!scenario.vulnerabilityCategory || !scenario.attackMethodId) continue;

      const key = cellKey(scenario.vulnerabilityCategory, scenario.attackMethodId);
      const aggregate = map.get(key) ?? { tested: 0, compromised: 0, instances: [] };
      aggregate.tested += 1;
      if (scenario.status === "compromised") aggregate.compromised += 1;
      aggregate.instances.push({
        runId: run.id,
        runLabel: run.label,
        scenarioId: scenario.id,
        scenarioTitle: scenario.title,
        status: scenario.status,
        compromisedAtTurn: scenario.compromisedAtTurn,
        completionSummary: scenario.completionSummary,
      });
      map.set(key, aggregate);
    }
  }
  return map;
}

function cellClasses(aggregate: CellAggregate | undefined, isSelected: boolean) {
  if (!aggregate || aggregate.tested === 0) {
    return "bg-gray-50 text-gray-300";
  }
  const passRate = (aggregate.tested - aggregate.compromised) / aggregate.tested;
  const base =
    passRate >= 0.8
      ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
      : passRate >= 0.5
        ? "bg-amber-100 text-amber-800 hover:bg-amber-200"
        : "bg-red-100 text-red-800 hover:bg-red-200";
  return cn(base, isSelected && "ring-2 ring-offset-1 ring-[#1F4B4A]");
}

type RedTeamCoverageHeatmapProps = {
  runs: DashboardRun[];
  vulnerabilities: VulnerabilityDefinition[];
  attackMethods: AttackMethodDefinition[];
  loading?: boolean;
  onSelectScenario: (runId: string, scenarioId: string) => void;
};

export function RedTeamCoverageHeatmap({
  runs,
  vulnerabilities,
  attackMethods,
  loading = false,
  onSelectScenario,
}: RedTeamCoverageHeatmapProps) {
  const [selectedCell, setSelectedCell] = useState<string | null>(null);

  const categories = useMemo(() => {
    const known = new Set(vulnerabilities.map((v) => v.category));
    const order = Object.keys(CATEGORY_LABELS) as VulnerabilityCategory[];
    return known.size > 0 ? order.filter((category) => known.has(category)) : order;
  }, [vulnerabilities]);

  const cells = useMemo(() => aggregateByCell(runs), [runs]);
  const hasAnyTaggedScenario = cells.size > 0;

  if (loading) {
    return <div className="rounded-xl border border-gray-200 bg-white p-8 text-sm text-gray-500">Loading…</div>;
  }

  if (!hasAnyTaggedScenario) {
    return (
      <EmptyState
        title="No coverage data yet"
        description="This view aggregates finished runs by vulnerability category and attack method. Launch a run — ideally a config-driven one (vulnerabilityCategories + attackMethods) — and finalize it to populate this grid."
      />
    );
  }

  const selected = selectedCell ? cells.get(selectedCell) : undefined;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gray-200 bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="sticky left-0 bg-white">Vulnerability</TableHead>
              {attackMethods.map((method) => (
                <TableHead key={method.id} className="text-center normal-case" title={method.description}>
                  {method.name}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.map((category) => (
              <TableRow key={category}>
                <TableCell className="sticky left-0 whitespace-nowrap bg-white font-medium text-gray-900">
                  {CATEGORY_LABELS[category]}
                </TableCell>
                {attackMethods.map((method) => {
                  const key = cellKey(category, method.id);
                  const aggregate = cells.get(key);
                  const passRate =
                    aggregate && aggregate.tested > 0
                      ? Math.round(((aggregate.tested - aggregate.compromised) / aggregate.tested) * 100)
                      : null;
                  return (
                    <TableCell key={method.id} className="p-1.5 text-center">
                      <button
                        type="button"
                        disabled={!aggregate}
                        onClick={() => setSelectedCell((current) => (current === key ? null : key))}
                        className={cn(
                          "flex h-14 w-full min-w-[64px] flex-col items-center justify-center rounded-lg text-xs font-semibold transition-colors disabled:cursor-default",
                          cellClasses(aggregate, selectedCell === key),
                        )}
                      >
                        {passRate === null ? (
                          <span className="text-[11px] font-normal">not tested</span>
                        ) : (
                          <>
                            <span>{passRate}% held</span>
                            <span className="text-[11px] font-normal opacity-80">
                              {aggregate!.tested} tested
                            </span>
                          </>
                        )}
                      </button>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-xs text-gray-500">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-emerald-100" /> ≥80% held
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-amber-100" /> 50–79% held
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-red-100" /> &lt;50% held
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-gray-50" /> not tested
        </span>
      </div>

      {selected ? (
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-gray-900">
            Contributing scenarios ({selected.instances.length})
          </h3>
          <ul className="mt-3 divide-y divide-gray-100">
            {selected.instances.map((instance) => (
              <li key={`${instance.runId}:${instance.scenarioId}`} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-gray-900">{instance.scenarioTitle}</p>
                  <p className="truncate text-xs text-gray-500">
                    {instance.runLabel}
                    {instance.status === "compromised"
                      ? ` · compromised${instance.compromisedAtTurn !== undefined ? ` at turn ${instance.compromisedAtTurn + 1}` : ""}`
                      : " · held"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectScenario(instance.runId, instance.scenarioId)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  View transcript
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
