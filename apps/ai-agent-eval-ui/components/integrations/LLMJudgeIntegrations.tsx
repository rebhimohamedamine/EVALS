"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  LockKeyhole,
  MoreHorizontal,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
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

type CatalogProvider = {
  id: string;
  label: string;
  backend: LLMJudgeProvider;
  logo: string;
  simpleIcon?: string;
  mark?: "flame" | "custom" | "letter";
  group: "Model providers" | "Cloud providers" | "Custom";
};

const PROVIDERS: CatalogProvider[] = [
  { id: "anthropic", label: "Anthropic", backend: "anthropic", logo: "/providers/anthropic.svg", group: "Model providers" },
  { id: "openai", label: "OpenAI", backend: "openai", logo: "/providers/openai.svg", group: "Model providers" },
  { id: "gemini", label: "Gemini", backend: "gemini", logo: "/providers/gemini.svg", group: "Model providers" },
  { id: "groq", label: "Groq", backend: "openai_compatible", logo: "", simpleIcon: "groq", group: "Model providers" },
  { id: "mistral", label: "Mistral", backend: "openai_compatible", logo: "", simpleIcon: "mistralai", group: "Model providers" },
  { id: "together", label: "Together.ai", backend: "openai_compatible", logo: "", mark: "letter", group: "Model providers" },
  { id: "fireworks", label: "Fireworks", backend: "openai_compatible", logo: "", mark: "flame", group: "Model providers" },
  { id: "perplexity", label: "Perplexity", backend: "openai_compatible", logo: "", simpleIcon: "perplexity", group: "Model providers" },
  { id: "cerebras", label: "Cerebras", backend: "openai_compatible", logo: "", mark: "letter", group: "Model providers" },
  { id: "baseten", label: "Baseten", backend: "openai_compatible", logo: "", mark: "letter", group: "Model providers" },
  { id: "lepton", label: "Lepton", backend: "openai_compatible", logo: "", mark: "letter", group: "Model providers" },
  { id: "replicate", label: "Replicate", backend: "openai_compatible", logo: "", simpleIcon: "replicate", group: "Model providers" },
  { id: "xai", label: "xAI", backend: "openai_compatible", logo: "", simpleIcon: "x", group: "Model providers" },
  { id: "ollama", label: "Ollama", backend: "ollama", logo: "/providers/ollama.svg", group: "Model providers" },
  { id: "azure_openai", label: "Azure OpenAI", backend: "azure_openai", logo: "/providers/azure.svg", group: "Cloud providers" },
  { id: "vertex", label: "Vertex AI", backend: "vertex", logo: "/providers/vertex.svg", group: "Cloud providers" },
  { id: "bedrock", label: "Bedrock", backend: "openai_compatible", logo: "", mark: "letter", group: "Cloud providers" },
  { id: "databricks", label: "Databricks", backend: "openai_compatible", logo: "", simpleIcon: "databricks", group: "Cloud providers" },
  { id: "custom", label: "Custom endpoint", backend: "openai_compatible", logo: "/providers/compatible.svg", mark: "custom", group: "Custom" },
];

const inputClass =
  "h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-[13px] text-gray-900 outline-none focus:border-2 focus:border-[#534AB7] focus:ring-[3px] focus:ring-[#534AB7]/10";

function catalogForIntegration(integration?: LLMJudgeIntegration) {
  const savedVariant = integration?.config.catalogProvider;
  if (savedVariant) {
    const saved = PROVIDERS.find((provider) => provider.id === savedVariant);
    if (saved) return saved;
  }
  if (integration?.provider === "openai_compatible") {
    const searchable = `${integration.name} ${integration.config.endpoint ?? ""}`.toLowerCase();
    return (
      PROVIDERS.find(
        (provider) =>
          provider.backend === "openai_compatible" &&
          provider.id !== "custom" &&
          searchable.includes(provider.id),
      ) ?? PROVIDERS.find((provider) => provider.id === "custom")!
    );
  }
  return PROVIDERS.find((provider) => provider.backend === integration?.provider) ?? PROVIDERS[1];
}

function avatarColor(name: string) {
  const palette = ["#534AB7", "#378ADD", "#0D9488", "#B45309", "#BE123C", "#7C3AED"];
  const hash = Array.from(name).reduce((total, char) => total + char.charCodeAt(0), 0);
  return palette[hash % palette.length];
}

function ProviderMark({ provider, size = 28 }: { provider: CatalogProvider; size?: 16 | 28 }) {
  if (provider.simpleIcon) {
    return (
      <span
        aria-hidden="true"
        className="shrink-0 bg-contain bg-center bg-no-repeat"
        style={{
          width: size,
          height: size,
          backgroundImage: `url(https://cdn.simpleicons.org/${provider.simpleIcon})`,
        }}
      />
    );
  }
  if (provider.mark === "flame") {
    return <span className="flex shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-600" style={{ width: size, height: size }}><Flame className={size === 16 ? "h-3 w-3" : "h-4 w-4"} /></span>;
  }
  if (provider.mark === "letter") {
    return <span className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white" style={{ width: size, height: size, backgroundColor: avatarColor(provider.label), fontSize: size === 16 ? 9 : 12 }}>{provider.label.charAt(0)}</span>;
  }
  return <Image src={provider.logo} alt="" width={size} height={size} className="shrink-0 rounded-md" />;
}

function emptyForm(projectId: string, provider = PROVIDERS[1]) {
  return {
    projectId,
    catalogId: provider.id,
    name: "",
    provider: provider.backend,
    model: "",
    endpoint: provider.id === "ollama" ? "http://localhost:11434" : "",
    apiKey: "",
    organization: "",
    openaiProject: "",
    apiVersion: "2024-12-01-preview",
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
  const provider = catalogForIntegration(integration);
  return {
    ...emptyForm(projectId, provider),
    projectId: integration.projectId,
    catalogId: provider.id,
    name: integration.name,
    provider: integration.provider,
    model: integration.config.model,
    endpoint: integration.config.endpoint ?? "",
    organization: integration.config.organization ?? "",
    openaiProject: integration.config.openaiProject ?? "",
    apiVersion: integration.config.apiVersion ?? "2024-12-01-preview",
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
  const selected = useMemo(() => integrations.find((item) => item.id === selectedId), [integrations, selectedId]);
  const [form, setForm] = useState(() => formFromIntegration(projectId, initialIntegrations[0]));
  const [formOpen, setFormOpen] = useState(Boolean(initialIntegrations[0]));
  const [formTab, setFormTab] = useState<"form" | "advanced">("form");
  const [authChoice, setAuthChoice] = useState<"api_key" | "federation">("api_key");
  const [showKey, setShowKey] = useState(false);
  const [replacingKey, setReplacingKey] = useState(!initialIntegrations[0]?.hasApiKey);
  const [models, setModels] = useState<string[]>([]);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<
    Record<string, { state: "success" | "error"; testedAt: number }>
  >({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const catalog = PROVIDERS.find((provider) => provider.id === form.catalogId) ?? PROVIDERS[1];
  const supportsFederation = ["anthropic", "gemini", "azure_openai", "vertex"].includes(catalog.id);
  const cloudIdentity = ["vertex", "bedrock", "databricks"].includes(catalog.id);
  const isAzure = catalog.id === "azure_openai";
  const isOllama = catalog.id === "ollama";
  const isCustom = catalog.backend === "openai_compatible";

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function chooseProvider(provider: CatalogProvider) {
    setForm((current) => ({
      ...current,
      catalogId: provider.id,
      provider: provider.backend,
      endpoint: provider.id === "ollama" && !current.endpoint ? "http://localhost:11434" : current.endpoint,
    }));
    setFormOpen(true);
  }

  function select(integration?: LLMJudgeIntegration) {
    setSelectedId(integration?.id ?? "");
    setForm(formFromIntegration(projectId, integration));
    setFormOpen(true);
    setReplacingKey(!integration?.hasApiKey);
    setModels([]);
    setMessage(null);
    setError(null);
    setMenuId(null);
  }

  async function refresh(preferredId = selectedId) {
    const rows = await fetchLLMJudgeIntegrations(projectId);
    setIntegrations(rows);
    onIntegrationsChange?.(rows);
    const next = rows.find((row) => row.id === preferredId) ?? rows[0];
    if (next) {
      select(next);
    } else {
      setSelectedId("");
      setForm(emptyForm(projectId, catalog));
      setFormOpen(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const headers = JSON.parse(form.headers || "{}") as Record<string, string>;
      const model =
        form.model.trim() ||
        form.deployment.trim() ||
        form.googleProject.trim();
      if (!model) throw new Error("Model or deployment name is required.");
      const saved = await saveLLMJudgeIntegration(
        {
          projectId,
          name: form.name.trim(),
          provider: form.provider,
          config: {
            model,
            endpoint: form.endpoint.trim() || undefined,
            organization: form.organization.trim() || undefined,
            openaiProject: form.openaiProject.trim() || undefined,
            apiVersion: form.apiVersion.trim() || undefined,
            deployment: form.deployment.trim() || undefined,
            googleProject: form.googleProject.trim() || undefined,
            location: form.location.trim() || undefined,
            authMode: form.authMode,
            headers,
            catalogProvider: form.catalogId,
          },
          credentials:
            form.apiKey || form.serviceAccountJson
              ? { apiKey: form.apiKey || undefined, serviceAccountJson: form.serviceAccountJson || undefined }
              : undefined,
          enabled: form.enabled,
          isDefault: form.isDefault,
        },
        selectedId || undefined,
      );
      await refresh(saved.id);
      setReplacingKey(false);
      setMessage("Connection saved.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to save connection.");
    } finally {
      setBusy(false);
    }
  }

  async function test(id = selectedId) {
    if (!id) {
      setError("Save the connection before testing it.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await testLLMJudgeIntegration(id);
      setStatuses((current) => ({
        ...current,
        [id]: { state: "success", testedAt: Date.now() },
      }));
      setMessage(`Connection valid · ${result.model}`);
    } catch (cause) {
      setStatuses((current) => ({
        ...current,
        [id]: { state: "error", testedAt: Date.now() },
      }));
      setError(cause instanceof Error ? cause.message : "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  async function discoverModels() {
    if (!selectedId) {
      setError("Save the connection before discovering models.");
      return;
    }
    setBusy(true);
    try {
      const rows = await fetchLLMJudgeModels(selectedId);
      setModels(rows);
      setMessage(rows.length ? `Key valid · ${rows.length} models available` : "Key valid · no models returned");
    } catch {
      setError("Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  const providerGroups = ["Model providers", "Cloud providers", "Custom"] as const;
  const effectiveDefaultId =
    integrations.find((integration) => integration.isDefault)?.id ?? null;
  const keyName = `${catalog.id.replaceAll("-", "_").toUpperCase()}_API_KEY`;
  const docsLabel = `${catalog.label} API key docs →`;

  return (
    <div className={cn("space-y-6", !compact && "mx-auto max-w-3xl")}>
      <section>
        <p className="mb-3 text-xs text-gray-500">Choose a provider</p>
        <div className="space-y-4">
          {providerGroups.map((group) => (
            <div key={group}>
              <p className="mb-2 text-xs font-medium text-gray-700">{group}</p>
              <div className="grid grid-cols-4 gap-2">
                {PROVIDERS.filter((provider) => provider.group === group).map((provider) => (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => chooseProvider(provider)}
                    className={cn(
                      "flex h-[72px] min-w-0 flex-col items-center justify-center rounded-md border bg-white px-1 transition hover:bg-gray-50",
                      group === "Custom" && "border-dashed",
                      form.catalogId === provider.id ? "border-2 border-[#534AB7] bg-[#F0EFFE]" : "border-gray-200",
                    )}
                  >
                    <ProviderMark provider={provider} />
                    <span className="mt-1.5 max-w-full truncate text-xs font-medium text-gray-800">{group === "Custom" ? "+ Custom endpoint" : provider.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-gray-200 pt-5">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs text-gray-500">Saved connections</p>
          <button type="button" onClick={() => select()} className="text-xs font-medium text-[#534AB7]">+ New</button>
        </div>
        <div className="overflow-visible rounded-md border border-gray-200">
          {integrations.length === 0 ? <p className="p-4 text-center text-[13px] text-gray-500">No saved connections</p> : integrations.map((integration) => {
            const provider = catalogForIntegration(integration);
            const status = statuses[integration.id];
            return (
              <div key={integration.id} className={cn("group relative flex h-11 items-center border-b border-gray-100 last:border-b-0", selectedId === integration.id && "border-l-2 border-l-[#534AB7] bg-gray-50")}>
                <button type="button" onClick={() => select(integration)} className="flex min-w-0 flex-1 items-center gap-2 px-3 text-left">
                  <ProviderMark provider={provider} size={16} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-gray-900">{integration.name}</span>
                    <span className="block truncate text-xs text-gray-500">
                      {provider.label} · {integration.config.model}
                      {status ? ` · tested ${new Date(status.testedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                    </span>
                  </span>
                  {!integration.enabled ? <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700">Disabled</span> : effectiveDefaultId === integration.id ? <span className="rounded bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">Default</span> : null}
                  {status ? (
                    <span
                      className={cn("h-2 w-2 rounded-full", status.state === "success" ? "bg-emerald-500" : "bg-red-500")}
                      title={`Last tested ${new Date(status.testedAt).toLocaleString()} — ${status.state === "success" ? "passed" : "failed"}`}
                    />
                  ) : null}
                </button>
                <button type="button" onClick={() => setMenuId(menuId === integration.id ? null : integration.id)} className="mr-2 flex h-7 w-7 items-center justify-center rounded text-gray-400 opacity-0 hover:bg-gray-200 group-hover:opacity-100"><MoreHorizontal className="h-4 w-4" /></button>
                {menuId === integration.id ? <div className="absolute right-2 top-9 z-20 w-36 rounded-md border border-gray-200 bg-white py-1 shadow-lg">
                  <button type="button" onClick={() => void test(integration.id)} className="w-full px-3 py-2 text-left text-xs hover:bg-gray-50">Test</button>
                  <button type="button" onClick={() => void setDefaultLLMJudgeIntegration(integration.id).then(() => refresh(integration.id))} className="w-full px-3 py-2 text-left text-xs hover:bg-gray-50">Set as default</button>
                  <button type="button" onClick={() => void deleteLLMJudgeIntegration(integration.id).then(() => refresh())} className="w-full px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50">Delete</button>
                </div> : null}
              </div>
            );
          })}
        </div>
      </section>

      {formOpen ? (
        <section className="border-t border-gray-200 pt-5">
          <p className="mb-2 text-[13px] text-gray-500">
            {selected ? `Editing: ${selected.name}` : "New connection"}
          </p>
          <div className="mb-5 flex border-b border-gray-200">
            {(["form", "advanced"] as const).map((tab) => <button key={tab} type="button" onClick={() => setFormTab(tab)} className={cn("border-b-2 px-4 py-2 text-[13px] capitalize", formTab === tab ? "border-[#534AB7] text-gray-900" : "border-transparent text-gray-500")}>{tab}</button>)}
          </div>

          {formTab === "advanced" ? (
            <div className="overflow-hidden rounded-md border border-gray-200 bg-gray-50">
              <div className="flex h-9 items-center justify-between border-b border-gray-200 px-3"><span className="text-xs text-gray-500">Raw configuration</span><button type="button" onClick={() => void navigator.clipboard.writeText(JSON.stringify(form, null, 2))} className="text-gray-400 hover:text-gray-800"><Copy className="h-4 w-4" /></button></div>
              <div className="grid grid-cols-[36px_minmax(0,1fr)]"><div className="border-r border-gray-200 p-3 text-right font-mono text-xs leading-[1.6] text-gray-400">{JSON.stringify(form, null, 2).split("\n").map((_, index) => <div key={index}>{index + 1}</div>)}</div><pre className="overflow-x-auto p-3 font-mono text-xs leading-[1.6] text-gray-800">{JSON.stringify(form, null, 2)}</pre></div>
            </div>
          ) : (
            <div className="space-y-5">
              <label className="block"><span className="mb-1.5 block text-[13px] text-gray-700">Connection name</span><input value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="e.g. production-judge" className={inputClass} /></label>
              <div><span className="mb-1.5 block text-[13px] text-gray-700">Provider</span><span className="inline-flex items-center gap-2 rounded-full bg-gray-100 px-3 py-1.5 text-[13px] text-gray-700"><ProviderMark provider={catalog} size={16} />{catalog.label}</span></div>

              {!isAzure && !cloudIdentity ? <label className="block"><span className="mb-1.5 flex items-center justify-between text-[13px] text-gray-700">Model <button type="button" onClick={() => void discoverModels()} className="text-[#534AB7]" aria-label="Discover models"><Search className="h-4 w-4" /></button></span><input list="judge-models" value={form.model} onChange={(event) => update("model", event.target.value)} placeholder="Model name" className={inputClass} /><datalist id="judge-models">{models.map((model) => <option key={model} value={model} />)}</datalist></label> : null}
              {(isOllama || isCustom) ? <label className="block"><span className="mb-1.5 block text-[13px] text-gray-700">Endpoint</span><input value={form.endpoint} onChange={(event) => update("endpoint", event.target.value)} placeholder={isOllama ? "http://localhost:11434" : "https://"} className={inputClass} /></label> : null}
              {isAzure ? <div className="space-y-3"><label className="block"><span className="mb-1.5 block text-[13px]">API base URL</span><input value={form.endpoint} onChange={(event) => update("endpoint", event.target.value)} className={inputClass} /></label><div className="grid grid-cols-2 gap-3"><label><span className="mb-1.5 block text-[13px]">API version</span><input value={form.apiVersion} onChange={(event) => update("apiVersion", event.target.value)} className={inputClass} /></label><label><span className="mb-1.5 block text-[13px]">Deployment name</span><input value={form.deployment} onChange={(event) => update("deployment", event.target.value)} className={inputClass} /></label></div></div> : null}
              {cloudIdentity ? <div className="grid grid-cols-2 gap-3"><label><span className="mb-1.5 block text-[13px]">Region</span><input value={form.location} onChange={(event) => update("location", event.target.value)} className={inputClass} /></label><label><span className="mb-1.5 block text-[13px]">Project or workspace ID</span><input value={form.googleProject} onChange={(event) => update("googleProject", event.target.value)} className={inputClass} /></label></div> : null}

              <div className="rounded-md border border-gray-200 p-4">
                <p className="text-[13px] font-medium text-gray-900">Authentication</p>
                <div className="mt-3 space-y-2">
                  <label className="flex items-start gap-2 text-[13px]"><input type="radio" checked={authChoice === "api_key"} onChange={() => setAuthChoice("api_key")} className="mt-0.5 accent-[#534AB7]" /><span><strong className="font-medium">API key</strong><span className="block text-xs text-gray-500">Use a {catalog.label} API key</span></span></label>
                  {supportsFederation ? <label className="flex items-start gap-2 text-[13px]"><input type="radio" checked={authChoice === "federation"} onChange={() => setAuthChoice("federation")} className="mt-0.5 accent-[#534AB7]" /><span><strong className="font-medium">Workload identity federation</strong><span className="block text-xs text-gray-500">Exchange a signed JWT for an access token</span></span></label> : null}
                </div>
                {authChoice === "api_key" ? <div className="mt-4"><div className="flex items-center justify-between"><code className="rounded bg-gray-100 px-2 py-1 text-[11px] text-gray-800">{keyName}</code><a href="https://platform.openai.com/docs" target="_blank" rel="noreferrer" className="text-xs text-[#534AB7]">{docsLabel}</a></div>{selected?.hasApiKey && !replacingKey ? <div className="mt-3"><div className="h-10 rounded-md bg-gray-100 px-3 py-2.5 font-mono text-[13px] text-gray-400">•••••••••••••••• <span className="font-sans">(saved)</span></div><button type="button" onClick={() => { setReplacingKey(true); update("apiKey", ""); }} className="mt-2 text-xs text-[#534AB7]">Replace key</button></div> : <div className="relative mt-3"><input type={showKey ? "text" : "password"} value={form.apiKey} onChange={(event) => update("apiKey", event.target.value)} autoComplete="new-password" className={cn(inputClass, "pr-10")} /><button type="button" onClick={() => setShowKey(!showKey)} className="absolute right-3 top-3 text-gray-400">{showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div>}<p className="mt-3 flex items-start gap-2 text-xs leading-5 text-gray-500"><LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>This key is encrypted at rest. It will never be returned to the browser after saving. <a href="#" className="text-[#534AB7]">Learn about our encryption</a></span></p><Button variant="outline" onClick={() => void discoverModels()} disabled={busy || !selectedId} className="mt-3 h-8 text-xs"><KeyRound className="mr-1.5 h-3.5 w-3.5" />Test key</Button></div> : <div className="mt-4 space-y-3"><input placeholder="Federation audience" className={inputClass} /><textarea placeholder="Signed JWT configuration" className="min-h-24 w-full rounded-md border border-gray-300 p-3 font-mono text-xs outline-none focus:border-[#534AB7]" /></div>}
              </div>

              <div className="flex items-center justify-between"><div><p className="text-[13px] font-medium text-gray-900">Connection enabled</p><p className="text-xs text-gray-500">Disabled connections are not used for evaluations.</p></div><button type="button" role="switch" aria-checked={form.enabled} onClick={() => update("enabled", !form.enabled)} className={cn("relative h-5 w-9 rounded-full", form.enabled ? "bg-[#534AB7]" : "bg-gray-300")}><span className={cn("absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform", form.enabled ? "translate-x-[18px]" : "translate-x-0.5")} /></button></div>
              <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" checked={form.isDefault} onChange={(event) => update("isDefault", event.target.checked)} className="mt-0.5 accent-[#534AB7]" /><span>Use as default judge for this project<span className="mt-0.5 block text-xs text-gray-500">New evaluations will use this connection unless overridden.</span></span></label>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
            <div className="flex gap-2"><Button variant="outline" disabled={busy || !selectedId} onClick={() => void test()} className="h-9 text-[13px]"><Sparkles className="mr-1.5 h-4 w-4" />Test connection</Button><Button variant="outline" disabled={busy || !selectedId} onClick={() => void discoverModels()} className="h-9 text-[13px]"><Search className="mr-1.5 h-4 w-4" />Discover models</Button></div>
            <div className="flex items-center gap-2">{selectedId ? <button type="button" onClick={() => void deleteLLMJudgeIntegration(selectedId).then(() => refresh(""))} className="flex h-9 items-center gap-1.5 px-2 text-[13px] text-red-600"><Trash2 className="h-4 w-4" />Delete</button> : null}<Button onClick={() => void save()} disabled={busy || !form.name.trim()} className="h-9 bg-[#534AB7] text-[13px] text-white hover:bg-[#463E9F]"><Save className="mr-1.5 h-4 w-4" />Save</Button></div>
          </div>
          {message ? <p className="mt-3 flex items-center gap-2 text-xs text-emerald-700"><CheckCircle2 className="h-4 w-4" />{message}</p> : null}
          {error ? <p className="mt-3 text-xs text-red-600">{error}</p> : null}
        </section>
      ) : null}
    </div>
  );
}
