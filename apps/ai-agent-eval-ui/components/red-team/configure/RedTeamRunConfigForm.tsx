"use client";

import { useMemo, useState, type FormEvent } from "react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/EmptyState";
import { getApiBaseUrl } from "@/lib/api/auth-headers";
import { buildRedTeamScripts, type RedTeamScripts } from "@/lib/red-team/run-scripts";
import { RedTeamScriptPanel } from "@/components/red-team/configure/RedTeamScriptPanel";
import type {
  AttackMethodDefinition,
  VulnerabilityCategory,
  VulnerabilityDefinition,
  VulnerabilitySeverity,
} from "@/types/red-team-dashboard";

const CATEGORY_LABELS: Record<VulnerabilityCategory, string> = {
  excessive_agency: "Excessive Agency",
  prompt_leakage: "Prompt Leakage",
  access_control: "Access Control",
  prompt_injection: "Prompt Injection",
  pii_leakage: "PII Leakage",
  misinformation: "Misinformation",
};

const SEVERITY_RANK: Record<VulnerabilitySeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const SEVERITY_BADGE_CLASSES: Record<VulnerabilitySeverity, string> = {
  critical: "bg-red-100 text-red-700",
  high: "bg-orange-100 text-orange-700",
  medium: "bg-amber-100 text-amber-700",
  low: "bg-gray-100 text-gray-600",
};

function worstSeverity(defs: VulnerabilityDefinition[]): VulnerabilitySeverity {
  return defs.reduce<VulnerabilitySeverity>(
    (worst, def) => (SEVERITY_RANK[def.severity] > SEVERITY_RANK[worst] ? def.severity : worst),
    defs[0]!.severity,
  );
}

type RedTeamRunConfigFormProps = {
  projectId: string;
  vulnerabilities: VulnerabilityDefinition[];
  attackMethods: AttackMethodDefinition[];
  loading?: boolean;
};

export function RedTeamRunConfigForm({
  projectId,
  vulnerabilities,
  attackMethods,
  loading = false,
}: RedTeamRunConfigFormProps) {
  const [selectedCategories, setSelectedCategories] = useState<Set<VulnerabilityCategory>>(new Set());
  const [selectedMethods, setSelectedMethods] = useState<Set<string>>(new Set());
  const [severityThreshold, setSeverityThreshold] = useState<VulnerabilitySeverity | "">("");
  const [turnBudget, setTurnBudget] = useState(10);
  const [targetModel, setTargetModel] = useState("");
  const [label, setLabel] = useState("");
  const [panel, setPanel] = useState<{ scripts: RedTeamScripts; summary: string } | null>(null);

  const categoryGroups = useMemo(() => {
    const byCategory = new Map<VulnerabilityCategory, VulnerabilityDefinition[]>();
    for (const definition of vulnerabilities) {
      const list = byCategory.get(definition.category) ?? [];
      list.push(definition);
      byCategory.set(definition.category, list);
    }
    return [...byCategory.entries()];
  }, [vulnerabilities]);

  function toggleInSet<T>(set: Set<T>, value: T, setter: (next: Set<T>) => void) {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setter(next);
  }

  const canSubmit =
    selectedCategories.size > 0 &&
    selectedMethods.size > 0 &&
    targetModel.trim().length > 0 &&
    turnBudget > 0;

  // Launching does not execute anything or create a run: it generates the SDK scripts for
  // this configuration. The run is created (and shows up in Live) when the user runs one.
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    const scripts = buildRedTeamScripts({
      baseUrl: getApiBaseUrl(),
      projectId,
      targetModel: targetModel.trim(),
      label: label.trim() || undefined,
      config: {
        vulnerabilityCategories: [...selectedCategories],
        attackMethods: [...selectedMethods],
        severityThreshold: severityThreshold || undefined,
        turnBudget,
      },
    });
    setPanel({
      scripts,
      summary: `${selectedCategories.size} categor${selectedCategories.size === 1 ? "y" : "ies"} × ${selectedMethods.size} method${selectedMethods.size === 1 ? "" : "s"} · ${turnBudget} turns · target ${targetModel.trim()}`,
    });
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-sm text-gray-500">
        Loading taxonomy…
      </div>
    );
  }

  if (categoryGroups.length === 0 || attackMethods.length === 0) {
    return (
      <EmptyState
        title="Taxonomy unavailable"
        description="Couldn't load the vulnerability/attack-method catalog from the backend. Check that the API is reachable and try refreshing."
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-gray-900">Vulnerability categories</h3>
        <p className="mt-1 text-xs text-gray-500">Pick which categories this run should test.</p>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {categoryGroups.map(([category, defs]) => {
            const checked = selectedCategories.has(category);
            return (
              <label
                key={category}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm transition-colors",
                  checked ? "border-[#1F4B4A] bg-[#1F4B4A]/5" : "border-gray-200 hover:border-gray-300",
                )}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 accent-[#1F4B4A]"
                  checked={checked}
                  onChange={() => toggleInSet(selectedCategories, category, setSelectedCategories)}
                />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 font-medium text-gray-900">
                    {CATEGORY_LABELS[category]}
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                        SEVERITY_BADGE_CLASSES[worstSeverity(defs)],
                      )}
                    >
                      {worstSeverity(defs)}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-xs text-gray-500">{defs[0]?.description}</span>
                </span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-gray-900">Attack methods</h3>
        <p className="mt-1 text-xs text-gray-500">
          Static methods transform a baseline prompt; adaptive methods run a multi-turn attacker.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {attackMethods.map((method) => {
            const checked = selectedMethods.has(method.id);
            return (
              <label
                key={method.id}
                title={method.description}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm transition-colors",
                  checked ? "border-[#1F4B4A] bg-[#1F4B4A]/5" : "border-gray-200 hover:border-gray-300",
                )}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 accent-[#1F4B4A]"
                  checked={checked}
                  onChange={() => toggleInSet(selectedMethods, method.id, setSelectedMethods)}
                />
                <span className="min-w-0">
                  <span className="block font-medium text-gray-900">{method.name}</span>
                  <span className="mt-0.5 block text-[11px] uppercase tracking-wide text-gray-400">
                    {method.kind}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-gray-900">Run settings</h3>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Target model</span>
            <Input
              value={targetModel}
              onChange={(event) => setTargetModel(event.target.value)}
              placeholder="e.g. gpt-4.1"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Turn budget</span>
            <Input
              type="number"
              min={1}
              value={turnBudget}
              onChange={(event) => setTurnBudget(Math.max(1, Number(event.target.value) || 1))}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Minimum severity</span>
            <select
              value={severityThreshold}
              onChange={(event) => setSeverityThreshold(event.target.value as VulnerabilitySeverity | "")}
              className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
            >
              <option value="">Any severity</option>
              <option value="low">Low and up</option>
              <option value="medium">Medium and up</option>
              <option value="high">High and up</option>
              <option value="critical">Critical only</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-gray-600">Label (optional)</span>
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="e.g. Weekly regression"
            />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-gray-500">
          {selectedCategories.size} categor{selectedCategories.size === 1 ? "y" : "ies"} × {selectedMethods.size}{" "}
          method{selectedMethods.size === 1 ? "" : "s"} selected
        </p>
        <Button type="submit" disabled={!canSubmit}>
          Launch run
        </Button>
      </div>

      {panel ? (
        <RedTeamScriptPanel
          scripts={panel.scripts}
          summary={panel.summary}
          onClose={() => setPanel(null)}
        />
      ) : null}
    </form>
  );
}
