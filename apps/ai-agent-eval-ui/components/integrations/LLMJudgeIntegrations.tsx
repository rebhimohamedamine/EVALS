"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import { CheckCircle2, Plus, RefreshCw, Save, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  deleteLLMJudgeIntegration,
  fetchLLMJudgeIntegrations,
  fetchLLMJudgeModels,
  saveLLMJudgeIntegration,
  setDefaultLLMJudgeIntegration,
  testLLMJudgeIntegration,
  type LLMJudgeIntegration,
  type LLMJudgeProvider,
} from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";

const PROVIDERS: Array<{
  value: LLMJudgeProvider;
  label: string;
  description: string;
  logo: string;
}> = [
  { value: "openai", label: "OpenAI", description: "GPT models", logo: "/providers/openai.svg" },
  { value: "anthropic", label: "Anthropic", description: "Claude models", logo: "/providers/anthropic.svg" },
  { value: "gemini", label: "Gemini", description: "Google AI API", logo: "/providers/gemini.svg" },
  { value: "vertex", label: "Vertex AI", description: "Google Cloud", logo: "/providers/vertex.svg" },
  { value: "azure_openai", label: "Azure OpenAI", description: "Azure deployments", logo: "/providers/azure.svg" },
  { value: "ollama", label: "Ollama", description: "Cloud or local", logo: "/providers/ollama.svg" },
  { value: "openai_compatible", label: "Compatible", description: "Custom endpoint", logo: "/providers/compatible.svg" },
];

function emptyForm(projectId: string) {
  return {
    projectId,
    name: "",
    provider: "openai" as LLMJudgeProvider,
    model: "",
    endpoint: "",
    apiKey: "",
    organization: "",
    openaiProject: "",
    apiVersion: "2024-10-21",
    deployment: "",
    googleProject: "",
    location: "us-central1",
    authMode: "api_key" as "api_key" | "service_account" | "adc",
    serviceAccountJson: "",
    headers: "{}",
    enabled: true,
    isDefault: false,
  };
}

function formFromIntegration(projectId: string, integration?: LLMJudgeIntegration) {
  if (!integration) return emptyForm(projectId);
  return {
    ...emptyForm(projectId),
    projectId: integration.projectId,
    name: integration.name,
    provider: integration.provider,
    model: integration.config.model,
    endpoint: integration.config.endpoint ?? "",
    organization: integration.config.organization ?? "",
    openaiProject: integration.config.openaiProject ?? "",
    apiVersion: integration.config.apiVersion ?? "2024-10-21",
    deployment: integration.config.deployment ?? "",
    googleProject: integration.config.googleProject ?? "",
    location: integration.config.location ?? "us-central1",
    authMode: integration.config.authMode ?? "api_key",
    headers: JSON.stringify(integration.config.headers ?? {}, null, 2),
    enabled: integration.enabled,
    isDefault: integration.isDefault,
  };
}

export function LLMJudgeIntegrations({
  projectId,
  initialIntegrations,
  compact = false,
  onIntegrationsChange,
}: {
  projectId: string;
  initialIntegrations: LLMJudgeIntegration[];
  compact?: boolean;
  onIntegrationsChange?: (integrations: LLMJudgeIntegration[]) => void;
}) {
  const [integrations, setIntegrations] = useState(initialIntegrations);
  const [selectedId, setSelectedId] = useState(initialIntegrations[0]?.id ?? "");
  const selected = useMemo(
    () => integrations.find((integration) => integration.id === selectedId),
    [integrations, selectedId],
  );
  const [form, setForm] = useState(() => formFromIntegration(projectId, initialIntegrations[0]));
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function select(integration?: LLMJudgeIntegration) {
    setSelectedId(integration?.id ?? "");
    setForm(formFromIntegration(projectId, integration));
    setModels([]);
    setMessage(null);
    setError(null);
  }

  async function refresh() {
    const rows = await fetchLLMJudgeIntegrations(projectId);
    setIntegrations(rows);
    onIntegrationsChange?.(rows);
    const next = rows.find((row) => row.id === selectedId) ?? rows[0];
    select(next);
  }

  async function save() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const headers = JSON.parse(form.headers || "{}") as Record<string, string>;
      const saved = await saveLLMJudgeIntegration(
        {
          projectId,
          name: form.name.trim(),
          provider: form.provider,
          config: {
            model: form.model.trim(),
            endpoint: form.endpoint.trim() || undefined,
            organization: form.organization.trim() || undefined,
            openaiProject: form.openaiProject.trim() || undefined,
            apiVersion: form.apiVersion.trim() || undefined,
            deployment: form.deployment.trim() || undefined,
            googleProject: form.googleProject.trim() || undefined,
            location: form.location.trim() || undefined,
            authMode: form.authMode,
            headers,
          },
          credentials:
            form.apiKey || form.serviceAccountJson
              ? {
                  apiKey: form.apiKey || undefined,
                  serviceAccountJson: form.serviceAccountJson || undefined,
                }
              : undefined,
          enabled: form.enabled,
          isDefault: form.isDefault,
        },
        selectedId || undefined,
      );
      await refresh();
      setSelectedId(saved.id);
      setMessage("Integration saved. Credentials are encrypted at rest.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save integration.");
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await testLLMJudgeIntegration(selectedId);
      setMessage(`Connection succeeded with ${result.model}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Connection failed.");
    } finally {
      setBusy(false);
    }
  }

  async function discoverModels() {
    if (!selectedId) return;
    setBusy(true);
    try {
      const rows = await fetchLLMJudgeModels(selectedId);
      setModels(rows);
      setMessage(rows.length ? `Found ${rows.length} models.` : "No models returned; enter one manually.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Model discovery failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? "space-y-4" : "space-y-6"}>
      {compact ? null : (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-violet-600">LLM Judge</p>
            <h1 className="mt-1 text-2xl font-semibold text-gray-950">LLM Integrations</h1>
            <p className="mt-2 max-w-2xl text-sm text-gray-600">
              Add a provider to enable faithfulness, relevance, planning, satisfaction, consistency,
              and other LLM-judged metrics.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void refresh()}>
              <RefreshCw className="mr-2 h-4 w-4" /> Refresh
            </Button>
            <Button variant="outline" onClick={() => select()}>
              <Plus className="mr-2 h-4 w-4" /> New integration
            </Button>
          </div>
        </div>
      )}

      <div className={cn("grid gap-6", compact ? "grid-cols-1" : "xl:grid-cols-[320px_minmax(0,1fr)]")}>
        <SectionCard title="Providers" description="Project judge configurations." bodyClassName="p-0 sm:p-0">
          <div className="p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
              Choose a provider
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {PROVIDERS.map((provider) => (
                <button
                  key={provider.value}
                  type="button"
                  onClick={() => update("provider", provider.value)}
                  className={cn(
                    "flex min-h-20 items-center gap-3 rounded-xl border bg-white p-3 text-left transition",
                    form.provider === provider.value
                      ? "border-violet-400 bg-violet-50 ring-2 ring-violet-100"
                      : "border-gray-200 hover:border-gray-300 hover:bg-gray-50",
                  )}
                >
                  <Image
                    src={provider.logo}
                    alt=""
                    width={36}
                    height={36}
                    className="h-9 w-9 shrink-0 rounded-lg"
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-gray-900">
                      {provider.label}
                    </span>
                    <span className="block truncate text-xs text-gray-500">
                      {provider.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 border-t border-gray-100 pt-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Saved connections
              </p>
              <Button size="sm" variant="outline" onClick={() => select()}>
                <Plus className="mr-1.5 h-3.5 w-3.5" /> New
              </Button>
            </div>
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {integrations.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-200 px-3 py-2 text-sm text-gray-500">
                  No integrations yet.
                </div>
              ) : (
                integrations.map((integration) => (
                  <button
                    key={integration.id}
                    type="button"
                    onClick={() => select(integration)}
                    className={cn(
                      "min-w-48 rounded-lg border px-3 py-2 text-left transition",
                      selectedId === integration.id
                        ? "border-violet-300 bg-violet-50"
                        : "border-gray-200 bg-white hover:bg-gray-50",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-gray-900">{integration.name}</span>
                      {integration.isDefault ? (
                        <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-700">Default</span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-gray-500">
                      {PROVIDERS.find((provider) => provider.value === integration.provider)?.label} · {integration.config.model}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </SectionCard>

        <SectionCard
          title="Configuration"
          description="Secrets are never returned to the browser after saving."
          action={
            <Button onClick={() => void save()} disabled={busy || !form.name.trim() || !form.model.trim()}>
              <Save className="mr-2 h-4 w-4" /> Save
            </Button>
          }
        >
          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Name</span>
              <Input value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="Production judge" />
            </label>
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Provider</span>
              <select value={form.provider} onChange={(event) => update("provider", event.target.value as LLMJudgeProvider)} className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm">
                {PROVIDERS.map((provider) => <option key={provider.value} value={provider.value}>{provider.label}</option>)}
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Model</span>
              <Input list="judge-models" value={form.model} onChange={(event) => update("model", event.target.value)} placeholder="gpt-4.1-mini" />
              <datalist id="judge-models">{models.map((model) => <option key={model} value={model} />)}</datalist>
            </label>
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Endpoint</span>
              <Input value={form.endpoint} onChange={(event) => update("endpoint", event.target.value)} placeholder="Provider default" />
            </label>

            {form.provider === "vertex" ? (
              <>
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-gray-700">Google project</span>
                  <Input value={form.googleProject} onChange={(event) => update("googleProject", event.target.value)} />
                </label>
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-gray-700">Location</span>
                  <Input value={form.location} onChange={(event) => update("location", event.target.value)} />
                </label>
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-gray-700">Authentication</span>
                  <select value={form.authMode} onChange={(event) => update("authMode", event.target.value as typeof form.authMode)} className="h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm">
                    <option value="service_account">Service-account JSON</option>
                    <option value="adc">Application Default Credentials</option>
                  </select>
                </label>
                {form.authMode === "service_account" ? (
                  <label className="space-y-1.5 md:col-span-2">
                    <span className="text-sm font-medium text-gray-700">Service-account JSON</span>
                    <textarea value={form.serviceAccountJson} onChange={(event) => update("serviceAccountJson", event.target.value)} className="min-h-32 w-full rounded-md border border-gray-300 p-3 font-mono text-xs" />
                  </label>
                ) : null}
              </>
            ) : null}

            {form.provider === "azure_openai" ? (
              <>
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-gray-700">Deployment</span>
                  <Input value={form.deployment} onChange={(event) => update("deployment", event.target.value)} />
                </label>
                <label className="space-y-1.5">
                  <span className="text-sm font-medium text-gray-700">API version</span>
                  <Input value={form.apiVersion} onChange={(event) => update("apiVersion", event.target.value)} />
                </label>
              </>
            ) : null}

            {form.provider !== "vertex" || form.authMode !== "adc" ? (
              <label className="space-y-1.5 md:col-span-2">
                <span className="text-sm font-medium text-gray-700">
                  API key {selected?.hasApiKey ? "(saved; leave blank to keep)" : ""}
                </span>
                <Input type="password" value={form.apiKey} onChange={(event) => update("apiKey", event.target.value)} autoComplete="new-password" />
              </label>
            ) : null}

            {form.provider === "openai_compatible" ? (
              <label className="space-y-1.5 md:col-span-2">
                <span className="text-sm font-medium text-gray-700">Additional headers (JSON)</span>
                <textarea value={form.headers} onChange={(event) => update("headers", event.target.value)} className="min-h-24 w-full rounded-md border border-gray-300 p-3 font-mono text-xs" />
              </label>
            ) : null}

            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={form.enabled} onChange={(event) => update("enabled", event.target.checked)} />
              Enabled
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={form.isDefault} onChange={(event) => update("isDefault", event.target.checked)} />
              Project default
            </label>
          </div>

          <div className="mt-6 flex flex-wrap gap-2 border-t border-gray-200 pt-5">
            <Button variant="outline" disabled={!selectedId || busy} onClick={() => void test()}>
              <Zap className="mr-2 h-4 w-4" /> Test connection
            </Button>
            <Button variant="outline" disabled={!selectedId || busy} onClick={() => void discoverModels()}>
              Discover models
            </Button>
            {selectedId && !selected?.isDefault ? (
              <Button variant="outline" onClick={() => void setDefaultLLMJudgeIntegration(selectedId).then(refresh)}>
                Set as default
              </Button>
            ) : null}
            {selectedId ? (
              <Button variant="outline" className="text-red-600" onClick={() => void deleteLLMJudgeIntegration(selectedId).then(refresh)}>
                <Trash2 className="mr-2 h-4 w-4" /> Delete
              </Button>
            ) : null}
          </div>

          {message ? (
            <div className="mt-4 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4" /> {message}
            </div>
          ) : null}
          {error ? <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div> : null}
        </SectionCard>
      </div>
    </div>
  );
}
