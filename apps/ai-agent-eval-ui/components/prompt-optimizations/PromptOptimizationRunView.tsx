"use client";

import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Diff, Loader2, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  PromptJson,
  PromptOptimizationLiveTrial,
  PromptOptimizationLogLine,
  PromptOptimizationReport,
} from "@/types/prompt-optimizations";

function meanScore(scores: Array<{ aggregate: number }> | undefined): number {
  if (!scores || scores.length === 0) return 0;
  return scores.reduce((sum, score) => sum + score.aggregate, 0) / scores.length;
}

export function promptToDisplay(prompt: PromptJson | Record<string, unknown> | undefined): string {
  if (!prompt) return "";
  if ("textTemplate" in prompt && typeof prompt.textTemplate === "string") {
    return prompt.textTemplate;
  }
  if ("messagesTemplate" in prompt && Array.isArray(prompt.messagesTemplate)) {
    return JSON.stringify({ "chat-prompt": prompt.messagesTemplate }, null, 2);
  }
  return JSON.stringify(prompt, null, 2);
}

function promptMessages(
  prompt: PromptJson | Record<string, unknown> | undefined,
): Array<{ role: string; content: string }> {
  if (!prompt) return [];
  if ("messagesTemplate" in prompt && Array.isArray(prompt.messagesTemplate)) {
    return prompt.messagesTemplate as Array<{ role: string; content: string }>;
  }
  if ("textTemplate" in prompt && typeof prompt.textTemplate === "string") {
    return [{ role: "user", content: prompt.textTemplate }];
  }
  return [];
}

function simpleDiff(baseline: string, current: string): Array<{ kind: "same" | "add" | "del"; text: string }> {
  const left = baseline.split("\n");
  const right = current.split("\n");
  const max = Math.max(left.length, right.length);
  const rows: Array<{ kind: "same" | "add" | "del"; text: string }> = [];
  for (let index = 0; index < max; index += 1) {
    const a = left[index];
    const b = right[index];
    if (a === b) {
      if (a !== undefined) rows.push({ kind: "same", text: a });
    } else {
      if (a !== undefined) rows.push({ kind: "del", text: a });
      if (b !== undefined) rows.push({ kind: "add", text: b });
    }
  }
  return rows;
}

type TrialRow = {
  candidateId: string;
  score: number;
  prompt: PromptJson | Record<string, unknown>;
  accepted: boolean;
  metric: string;
};

function trialsFromReport(report: PromptOptimizationReport): TrialRow[] {
  const accepted = new Set(report.acceptedIterations.map((item) => item.afterId));
  accepted.add("candidate-0");
  const metric =
    Object.values(report.scores)[0]?.[0]?.metrics[0]?.name ??
    Object.keys(Object.values(report.scores)[0]?.[0]?.scoresByMetric ?? {})[0] ??
    "score";
  return Object.keys(report.prompts)
    .sort((a, b) => {
      const ai = Number(a.replace("candidate-", "")) || 0;
      const bi = Number(b.replace("candidate-", "")) || 0;
      return ai - bi;
    })
    .map((candidateId) => ({
      candidateId,
      score: meanScore(report.scores[candidateId]),
      prompt: report.prompts[candidateId]!,
      accepted: accepted.has(candidateId) || candidateId === report.bestId,
      metric,
    }));
}

function trialsFromLive(trials: PromptOptimizationLiveTrial[]): TrialRow[] {
  return trials.map((trial) => ({
    candidateId: trial.candidateId,
    score: trial.score,
    prompt: trial.prompt,
    accepted: trial.accepted || trial.candidateId === "candidate-0",
    metric: trial.metric,
  }));
}

export function PromptOptimizationRunView({
  title,
  running,
  percent,
  logs,
  liveTrials,
  report,
  configSummary,
  onBack,
}: {
  title: string;
  running: boolean;
  percent: number;
  logs: PromptOptimizationLogLine[];
  liveTrials: PromptOptimizationLiveTrial[];
  report: PromptOptimizationReport | null;
  configSummary?: Record<string, string>;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"logs" | "trials" | "configuration">("logs");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  const trialRows = useMemo(() => {
    const rows = report ? trialsFromReport(report) : trialsFromLive(liveTrials);
    if (!query.trim()) return rows;
    const needle = query.trim().toLowerCase();
    return rows.filter(
      (row) =>
        row.candidateId.toLowerCase().includes(needle) ||
        promptToDisplay(row.prompt).toLowerCase().includes(needle),
    );
  }, [liveTrials, query, report]);

  const chartData = useMemo(
    () =>
      (report ? trialsFromReport(report) : trialsFromLive(liveTrials)).map((row) => ({
        name: row.candidateId.replace("candidate-", "c"),
        fullName: row.candidateId,
        score: Number(row.score.toFixed(4)),
        metric: row.metric,
      })),
    [liveTrials, report],
  );

  const bestId =
    report?.bestId ??
    liveTrials.reduce<string | null>((best, trial) => {
      if (!best) return trial.bestId;
      return trial.bestId;
    }, null) ??
    trialRows[trialRows.length - 1]?.candidateId ??
    "candidate-0";

  const selected =
    trialRows.find((row) => row.candidateId === (selectedId ?? bestId)) ??
    trialRows.find((row) => row.candidateId === bestId) ??
    trialRows[0] ??
    null;

  const baseline = trialRows.find((row) => row.candidateId === "candidate-0") ?? null;
  const baselineScore = baseline?.score ?? report?.baselineScore ?? 0;
  const selectedScore = selected?.score ?? report?.bestScore ?? 0;
  const lift =
    baselineScore > 0 ? ((selectedScore - baselineScore) / baselineScore) * 100 : selectedScore * 100;
  const metricName = selected?.metric ?? chartData[0]?.metric ?? "score";
  const selectedMessages = promptMessages(selected?.prompt);
  const diffRows =
    showDiff && baseline && selected
      ? simpleDiff(promptToDisplay(baseline.prompt), promptToDisplay(selected.prompt))
      : [];

  return (
    <div className="min-h-[calc(100vh-5rem)] w-full bg-white">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
        <div>
          <p className="text-xs text-gray-500">Prompt Studio / Run</p>
          <h1 className="text-lg font-semibold text-gray-950">{title}</h1>
          {report?.usage ? (
            <p className="mt-1 text-xs text-gray-500">
              Usage · {report.usage.generationCalls} gens · {report.usage.rewriteCalls}{" "}
              rewrites · ~{report.usage.charsIn + report.usage.charsOut} chars
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          {running ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-violet-200 bg-accent-soft px-3 py-1 text-xs font-medium text-violet-700">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Running · {percent}%
            </span>
          ) : (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
              Completed
            </span>
          )}
          <Button type="button" variant="outline" className="h-8" onClick={onBack}>
            Back
          </Button>
        </div>
      </header>

      <section className="border-b border-gray-200 px-5 py-4">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-medium text-gray-900">Optimization progress</h2>
          <span className="text-xs text-gray-500">{metricName}</span>
        </div>
        <div className="h-56 w-full">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-gray-500">
              Waiting for first trial…
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 1]} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(value) => [
                    typeof value === "number" ? value.toFixed(4) : String(value ?? ""),
                    metricName,
                  ]}
                  labelFormatter={(_, payload) =>
                    String(payload?.[0]?.payload?.fullName ?? "")
                  }
                />
                <Line
                  type="monotone"
                  dataKey="score"
                  stroke="#1F4B4A"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
          <span className="inline-block h-2 w-2 rounded-full bg-[#1F4B4A]" />
          {metricName}
        </div>
      </section>

      <div className="grid gap-0 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <section className="min-w-0 border-r border-gray-200">
          <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-2">
            {(["logs", "trials", "configuration"] as const).map((item) => (
              <button
                key={item}
                type="button"
                className={`rounded-md px-3 py-1.5 text-sm capitalize ${
                  tab === item
                    ? "bg-gray-900 text-white"
                    : "text-gray-600 hover:bg-gray-100"
                }`}
                onClick={() => setTab(item)}
              >
                {item}
              </button>
            ))}
          </div>

          {tab === "logs" ? (
            <div className="max-h-[28rem] space-y-2 overflow-auto p-4 font-mono text-[12px]">
              {running ? (
                <div className="mb-3">
                  <div className="mb-1 flex items-center justify-between text-xs text-gray-500">
                    <span>{report?.algorithm ?? "Optimization"}</span>
                    <span>{percent}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-100">
                    <div
                      className="h-full rounded-full bg-[#1F4B4A] transition-all"
                      style={{ width: `${Math.max(4, percent)}%` }}
                    />
                  </div>
                </div>
              ) : null}
              {logs.length === 0 ? (
                <p className="text-gray-500">No logs yet.</p>
              ) : (
                logs.map((line) => (
                  <div
                    key={line.id}
                    className={`rounded px-2 py-1 ${
                      line.level === "warn"
                        ? "bg-amber-50 text-amber-800"
                        : line.level === "error"
                          ? "bg-red-50 text-red-700"
                          : "text-gray-700"
                    }`}
                  >
                    <span className="text-gray-400">{new Date(line.at).toLocaleTimeString()} </span>
                    {line.message}
                  </div>
                ))
              )}
            </div>
          ) : null}

          {tab === "trials" ? (
            <div className="p-4">
              <div className="mb-3 flex items-center gap-2">
                <Search className="h-4 w-4 text-gray-400" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by name"
                  className="h-8"
                />
              </div>
              <div className="max-h-[28rem] overflow-auto rounded-md border border-gray-200">
                <table className="w-full text-left text-[13px]">
                  <thead className="sticky top-0 bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Trial</th>
                      <th className="px-3 py-2 font-medium">Prompt</th>
                      <th className="px-3 py-2 font-medium">{metricName}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trialRows.map((row) => {
                      const active = selected?.candidateId === row.candidateId;
                      return (
                        <tr
                          key={row.candidateId}
                          className={`cursor-pointer border-t border-gray-100 ${
                            active ? "bg-accent-soft" : "hover:bg-gray-50"
                          }`}
                          onClick={() => setSelectedId(row.candidateId)}
                        >
                          <td className="px-3 py-2 align-top">
                            <div className="font-medium text-gray-900">{row.candidateId}</div>
                            {row.candidateId === bestId ? (
                              <div className="text-[11px] text-emerald-700">Best prompt</div>
                            ) : null}
                          </td>
                          <td className="max-w-[280px] truncate px-3 py-2 font-mono text-[11px] text-gray-600">
                            {promptToDisplay(row.prompt)}
                          </td>
                          <td className="px-3 py-2 align-top font-medium text-gray-900">
                            {row.score.toFixed(3)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {tab === "configuration" ? (
            <div className="space-y-2 p-4 text-sm text-gray-700">
              {Object.entries(configSummary ?? {}).map(([key, value]) => (
                <div
                  key={key}
                  className="flex items-start justify-between gap-4 rounded-md border border-gray-200 px-3 py-2"
                >
                  <span className="text-gray-500">{key}</span>
                  <span className="text-right font-medium text-gray-900">{value}</span>
                </div>
              ))}
              {report ? (
                <>
                  <div className="flex items-start justify-between gap-4 rounded-md border border-gray-200 px-3 py-2">
                    <span className="text-gray-500">Algorithm</span>
                    <span className="font-medium text-gray-900">{report.algorithm}</span>
                  </div>
                  <div className="flex items-start justify-between gap-4 rounded-md border border-gray-200 px-3 py-2">
                    <span className="text-gray-500">Candidates</span>
                    <span className="font-medium text-gray-900">
                      {Object.keys(report.prompts).length}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 rounded-md border border-gray-200 px-3 py-2">
                    <span className="text-gray-500">Goldens</span>
                    <span className="font-medium text-gray-900">{report.goldenCount}</span>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}
        </section>

        <aside className="min-w-0 p-4">
          {selected ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-gray-200 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-gray-500">
                      {selected.candidateId === bestId ? "Best prompt" : selected.candidateId}
                    </p>
                    <p className="mt-1 text-3xl font-semibold text-gray-950">
                      {selectedScore.toFixed(3)}
                    </p>
                    <p className="mt-1 text-sm text-gray-500">
                      {baselineScore.toFixed(3)} → {selectedScore.toFixed(3)}{" "}
                      <span className={lift >= 0 ? "text-emerald-600" : "text-red-600"}>
                        {lift >= 0 ? "+" : ""}
                        {lift.toFixed(3)}%
                      </span>
                    </p>
                    <p className="mt-2 inline-flex items-center gap-2 text-xs text-gray-600">
                      <span className="h-2 w-2 rounded-full bg-red-500" />
                      {metricName}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8 gap-1.5"
                    onClick={() => setShowDiff((open) => !open)}
                    title="Compare with baseline prompt"
                  >
                    <Diff className="h-3.5 w-3.5" />
                    Diff
                  </Button>
                </div>
              </div>

              {showDiff ? (
                <div className="rounded-xl border border-gray-200 p-3">
                  <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">
                    Diff vs baseline
                  </p>
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-4">
                    {diffRows.map((row, index) => (
                      <div
                        key={`${row.kind}-${index}`}
                        className={
                          row.kind === "add"
                            ? "bg-emerald-50 text-emerald-800"
                            : row.kind === "del"
                              ? "bg-red-50 text-red-700"
                              : "text-gray-700"
                        }
                      >
                        {row.kind === "add" ? "+ " : row.kind === "del" ? "- " : "  "}
                        {row.text}
                      </div>
                    ))}
                  </pre>
                </div>
              ) : null}

              <div className="rounded-xl border border-gray-200">
                <div className="border-b border-gray-200 px-3 py-2 text-sm font-medium text-gray-900">
                  chat-prompt
                </div>
                <div className="space-y-3 p-3">
                  {selectedMessages.length === 0 ? (
                    <pre className="whitespace-pre-wrap font-mono text-[12px] text-gray-800">
                      {promptToDisplay(selected.prompt)}
                    </pre>
                  ) : (
                    selectedMessages.map((message, index) => (
                      <div key={`${message.role}-${index}`}>
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                          {message.role}
                        </p>
                        <pre className="whitespace-pre-wrap rounded-md bg-gray-50 p-3 font-mono text-[12px] leading-5 text-gray-800">
                          {message.content}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-gray-500">Select a trial to inspect the prompt.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
