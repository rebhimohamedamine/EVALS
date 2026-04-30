"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getPlaygroundCases } from "@/lib/mock-dashboard-data";

export default function PlaygroundsPage() {
  const params = useParams<{ id: string }>();
  const [query, setQuery] = useState("");

  const cases = getPlaygroundCases(params.id);
  const filtered = useMemo(() => {
    return cases.filter((item) =>
      item.title.toLowerCase().includes(query.toLowerCase()),
    );
  }, [cases, query]);

  const [activeCaseId, setActiveCaseId] = useState<string>(filtered[0]?.id ?? "");
  const activeCase = filtered.find((item) => item.id === activeCaseId) ?? filtered[0];
  const [output, setOutput] = useState(activeCase?.output ?? "");

  const runEvaluation = () => {
    if (!activeCase) {
      return;
    }

    setOutput(`${activeCase.output}\n\nRe-run completed with confidence: ${activeCase.score}%`);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">
          Test Cases
        </h2>
        <Input
          className="mt-3"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find case"
        />

        <div className="mt-3 space-y-2">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveCaseId(item.id);
                setOutput(item.output);
              }}
              className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                activeCase?.id === item.id
                  ? "border-gray-900 bg-gray-900 text-white"
                  : "border-gray-200 bg-white text-gray-800 hover:bg-gray-50"
              }`}
            >
              <p className="text-sm font-medium">{item.title}</p>
              <p
                className={`mt-1 text-xs ${
                  activeCase?.id === item.id ? "text-gray-200" : "text-gray-500"
                }`}
              >
                Score {item.score}%
              </p>
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
        {activeCase ? (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-lg font-semibold text-gray-900">{activeCase.title}</h3>
              <Button onClick={runEvaluation}>Run Evaluation</Button>
            </div>

            <div className="mt-4 grid gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Input
                </p>
                <p className="mt-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-3 text-sm text-gray-700">
                  {activeCase.input}
                </p>
              </div>

              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Output
                </span>
                <textarea
                  value={output}
                  onChange={(event) => setOutput(event.target.value)}
                  rows={8}
                  className="mt-2 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700 outline-none ring-0 placeholder:text-gray-400 focus:border-gray-400"
                />
              </label>
            </div>
          </>
        ) : (
          <p className="text-sm text-gray-500">No playground cases found.</p>
        )}
      </section>
    </div>
  );
}
