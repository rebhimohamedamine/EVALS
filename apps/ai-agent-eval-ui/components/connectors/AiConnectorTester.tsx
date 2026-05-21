"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Play, Plus, RefreshCw, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  createEvalConnector,
  fetchEvalConnectors,
  testEvalConnector,
  updateEvalConnector,
} from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type {
  CreateEvalConnectorInput,
  EvalConnector,
  EvalHttpMethod,
  TestEvalConnectorResult,
} from "@/types/nocode-pipeline";

type AiConnectorTesterProps = {
  initialConnectors: EvalConnector[];
};

const METHODS: EvalHttpMethod[] = ["POST", "GET", "PUT", "PATCH", "DELETE"];
const MAX_TIMEOUT_MS = 900_000;

const DEFAULT_PAYLOAD = JSON.stringify(
  {
    question: "{{input.question}}",
    metadata: {
      source: "qwery-eval-connector-test",
    },
  },
  null,
  2,
);

const DEFAULT_SAMPLE_INPUT = JSON.stringify(
  {
    question: "Show the first 5 rows from the connected datasource.",
  },
  null,
  2,
);

function pretty(value: unknown) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function parseJsonObject(value: string, label: string): Record<string, unknown> {
  const parsed = parseJson(value, label);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function parseStringRecord(value: string, label: string): Record<string, string> {
  const parsed = parseJsonObject(value, label);
  return Object.fromEntries(
    Object.entries(parsed).map(([key, entry]) => [key, String(entry)]),
  );
}

function parseJson(value: string, label: string): unknown {
  try {
    return value.trim().length > 0 ? JSON.parse(value) : {};
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }
}

function connectorFormState(connector?: EvalConnector) {
  return {
    projectId: connector?.projectId ?? "default",
    name: connector?.name ?? "",
    url: connector?.config.url ?? "",
    method: connector?.config.method ?? "POST",
    responsePath: connector?.config.responsePath ?? "",
    timeoutMs: String(connector?.config.timeoutMs ?? 30_000),
    retries: String(connector?.config.retries ?? 0),
    headers: JSON.stringify(connector?.config.headers ?? {}, null, 2),
    payloadTemplate: connector
      ? JSON.stringify(connector.config.payloadTemplate ?? {}, null, 2)
      : DEFAULT_PAYLOAD,
  };
}

type ConnectorFormState = ReturnType<typeof connectorFormState>;

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <div className="min-w-0 rounded-md border border-gray-200 bg-gray-50">
      <div className="border-b border-gray-200 px-3 py-2 text-xs font-semibold uppercase text-gray-500">
        {title}
      </div>
      <pre className="max-h-[320px] overflow-auto p-3 text-xs leading-5 text-gray-800">
        {pretty(value)}
      </pre>
    </div>
  );
}

export function AiConnectorTester({
  initialConnectors,
}: AiConnectorTesterProps) {
  const [connectors, setConnectors] = useState(initialConnectors);
  const [selectedId, setSelectedId] = useState(initialConnectors[0]?.id ?? "");
  const selectedConnector = useMemo(
    () => connectors.find((connector) => connector.id === selectedId),
    [connectors, selectedId],
  );
  const [form, setForm] = useState<ConnectorFormState>(() =>
    connectorFormState(initialConnectors[0]),
  );
  const [sampleInput, setSampleInput] = useState(DEFAULT_SAMPLE_INPUT);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestEvalConnectorResult | null>(null);

  function updateForm<K extends keyof ConnectorFormState>(
    key: K,
    value: ConnectorFormState[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function selectConnector(id: string) {
    setSelectedId(id);
    setResult(null);
    setError(null);
    setStatus(null);
    setForm(connectorFormState(connectors.find((connector) => connector.id === id)));
  }

  function newConnector() {
    setSelectedId("");
    setResult(null);
    setError(null);
    setStatus(null);
    setForm(connectorFormState());
  }

  async function refreshConnectors() {
    setError(null);
    const fresh = await fetchEvalConnectors();
    setConnectors(fresh);
    if (selectedId && fresh.some((connector) => connector.id === selectedId)) {
      return;
    }
    const first = fresh[0];
    setSelectedId(first?.id ?? "");
    setForm(connectorFormState(first));
  }

  function buildConnectorInput(): CreateEvalConnectorInput {
    if (!form.name.trim()) throw new Error("Connector name is required.");
    if (!form.url.trim()) throw new Error("Connector URL is required.");

    const timeoutMs = Number(form.timeoutMs);
    const retries = Number(form.retries);

    if (
      !Number.isFinite(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > MAX_TIMEOUT_MS
    ) {
      throw new Error(`Timeout must be between 1 and ${MAX_TIMEOUT_MS} ms.`);
    }
    if (!Number.isInteger(retries) || retries < 0) {
      throw new Error("Retries must be zero or a positive integer.");
    }

    return {
      projectId: form.projectId.trim() || "default",
      name: form.name.trim(),
      config: {
        url: form.url.trim(),
        method: form.method,
        headers: parseStringRecord(form.headers, "Headers"),
        payloadTemplate: parseJson(form.payloadTemplate, "Payload template"),
        responsePath: form.responsePath.trim() || null,
        timeoutMs,
        retries,
      },
    };
  }

  async function saveConnector() {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const input = buildConnectorInput();
      const saved = selectedId
        ? await updateEvalConnector(selectedId, input)
        : await createEvalConnector(input);

      setConnectors((current) => {
        const next = current.filter((connector) => connector.id !== saved.id);
        return [saved, ...next];
      });
      setSelectedId(saved.id);
      setForm(connectorFormState(saved));
      setStatus("Connector saved.");
      return saved;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save connector.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function runTest() {
    setTesting(true);
    setError(null);
    setStatus(null);
    setResult(null);

    try {
      let connectorId = selectedId;
      if (!connectorId) {
        const saved = await saveConnector();
        connectorId = saved?.id ?? "";
      }
      if (!connectorId) return;

      const response = await testEvalConnector(connectorId, {
        input: parseJsonObject(sampleInput, "Sample input"),
        metadata: {
          source: "connector-test-ui",
        },
      });

      setResult(response);
      setStatus("Connector test completed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connector test failed.");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-gray-500">
            AI Connectors
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-gray-950">
            Test Connector
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={refreshConnectors}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
          <Button variant="outline" onClick={newConnector}>
            <Plus className="mr-2 h-4 w-4" />
            New
          </Button>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[320px_minmax(0,1fr)]">
        <SectionCard
          title="Connectors"
          description="Saved HTTP connectors for this workspace."
          bodyClassName="p-0 sm:p-0"
        >
          <div className="divide-y divide-gray-100">
            {connectors.length === 0 ? (
              <div className="px-5 py-4 text-sm text-gray-500">
                No connectors yet.
              </div>
            ) : (
              connectors.map((connector) => {
                const active = connector.id === selectedId;
                return (
                  <button
                    key={connector.id}
                    type="button"
                    onClick={() => selectConnector(connector.id)}
                    className={cn(
                      "flex w-full items-start gap-3 px-5 py-4 text-left transition-colors",
                      active ? "bg-gray-100" : "hover:bg-gray-50",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-1 h-2.5 w-2.5 rounded-full",
                        active ? "bg-gray-900" : "bg-gray-300",
                      )}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-gray-900">
                        {connector.name}
                      </span>
                      <span className="mt-1 block truncate text-xs text-gray-500">
                        {connector.config.method} {connector.config.url}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </SectionCard>

        <div className="space-y-6">
          <SectionCard
            title="Configuration"
            description="Define how qwery-eval calls the AI app."
            action={
              <Button onClick={saveConnector} disabled={saving}>
                <Save className="mr-2 h-4 w-4" />
                {saving ? "Saving" : "Save"}
              </Button>
            }
          >
            <div className="grid gap-4 lg:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">Name</span>
                <Input
                  value={form.name}
                  onChange={(event) => updateForm("name", event.target.value)}
                  placeholder="Production agent"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Project
                </span>
                <Input
                  value={form.projectId}
                  onChange={(event) => updateForm("projectId", event.target.value)}
                  placeholder="default"
                />
              </label>
              <label className="space-y-1.5 lg:col-span-2">
                <span className="text-sm font-medium text-gray-700">URL</span>
                <Input
                  value={form.url}
                  onChange={(event) => updateForm("url", event.target.value)}
                  placeholder="http://localhost:4096/api/query"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">Method</span>
                <select
                  value={form.method}
                  onChange={(event) =>
                    updateForm("method", event.target.value as EvalHttpMethod)
                  }
                  className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
                >
                  {METHODS.map((method) => (
                    <option key={method} value={method}>
                      {method}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Response path
                </span>
                <Input
                  value={form.responsePath}
                  onChange={(event) =>
                    updateForm("responsePath", event.target.value)
                  }
                  placeholder="results.0.answer"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Timeout ms
                </span>
                <Input
                  value={form.timeoutMs}
                  onChange={(event) => updateForm("timeoutMs", event.target.value)}
                  inputMode="numeric"
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-sm font-medium text-gray-700">Retries</span>
                <Input
                  value={form.retries}
                  onChange={(event) => updateForm("retries", event.target.value)}
                  inputMode="numeric"
                />
              </label>
              <label className="space-y-1.5 lg:col-span-2">
                <span className="text-sm font-medium text-gray-700">Headers</span>
                <textarea
                  value={form.headers}
                  onChange={(event) => updateForm("headers", event.target.value)}
                  spellCheck={false}
                  className="min-h-[112px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-5 text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
                />
              </label>
              <label className="space-y-1.5 lg:col-span-2">
                <span className="text-sm font-medium text-gray-700">
                  Payload template
                </span>
                <textarea
                  value={form.payloadTemplate}
                  onChange={(event) =>
                    updateForm("payloadTemplate", event.target.value)
                  }
                  spellCheck={false}
                  className="min-h-[180px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-5 text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
                />
              </label>
            </div>
          </SectionCard>

          <SectionCard
            title="Test"
            description="Run the connector with sample dataset-like input."
            action={
              <Button onClick={runTest} disabled={testing || saving}>
                <Play className="mr-2 h-4 w-4" />
                {testing ? "Running" : "Run Test"}
              </Button>
            }
          >
            <div className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-gray-700">
                  Sample input
                </span>
                <textarea
                  value={sampleInput}
                  onChange={(event) => setSampleInput(event.target.value)}
                  spellCheck={false}
                  className="min-h-[132px] w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-5 text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300"
                />
              </label>

              {status ? (
                <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{status}</span>
                </div>
              ) : null}

              {error ? (
                <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
                  {error}
                </div>
              ) : null}

              {result ? (
                <div className="grid gap-4 xl:grid-cols-3">
                  <JsonBlock title="Output" value={result.output} />
                  <JsonBlock title="Request" value={result.request} />
                  <JsonBlock title="Response" value={result.response} />
                </div>
              ) : null}
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
