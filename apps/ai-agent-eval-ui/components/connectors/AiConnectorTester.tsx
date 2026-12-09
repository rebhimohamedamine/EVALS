"use client";

import { useMemo, useState } from "react";
import {
  Braces,
  ChevronDown,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileJson,
  Gauge,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  Shield,
  Trash2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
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

type AiConnectorTesterProps = { initialConnectors: EvalConnector[]; defaultProjectId?: string };
type EditorTab =
  | "body"
  | "headers"
  | "authorization"
  | "output"
  | "throttling"
  | "general";
type HeaderRow = { id: string; key: string; value: string };
type AuthType = "none" | "api-key" | "bearer" | "basic";
type PingView = "output" | "request" | "response";

const METHODS: EvalHttpMethod[] = ["GET", "POST", "PUT", "PATCH"];
const MAX_TIMEOUT_MS = 900_000;
const DEFAULT_PAYLOAD = JSON.stringify(
  { question: "{{input.question}}", metadata: { source: "connector-test-ui" } },
  null,
  2,
);
const DEFAULT_SAMPLE_INPUT = JSON.stringify(
  { question: "Show the first 5 rows from the connected datasource." },
  null,
  2,
);
const fieldClass =
  "h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-[13px] text-gray-900 outline-none transition focus:border-2 focus:border-[#1F4B4A] focus:ring-[3px] focus:ring-[#1F4B4A]/15";

function parseJson(value: string, label: string): unknown {
  try {
    return value.trim() ? JSON.parse(value) : {};
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }
}

function parseJsonObject(value: string, label: string): Record<string, unknown> {
  const parsed = parseJson(value, label);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed as Record<string, unknown>;
}

function headerRows(headers: Record<string, string> = {}): HeaderRow[] {
  return Object.entries(headers).map(([key, value], index) => ({
    id: `${key}-${index}`,
    key,
    value,
  }));
}

function connectorFormState(connector?: EvalConnector, defaultProjectId = "default") {
  return {
    projectId: connector?.projectId ?? defaultProjectId,
    name: connector?.name ?? "",
    description: "",
    url: connector?.config.url ?? "",
    method: (connector?.config.method === "DELETE"
      ? "POST"
      : connector?.config.method ?? "POST") as EvalHttpMethod,
    responsePath: connector?.config.responsePath ?? "",
    retrievalPath: "",
    toolCallsPath: "",
    timeoutMs: String(connector?.config.timeoutMs ?? 30_000),
    concurrency: "20",
    retries: String(connector?.config.retries ?? 0),
    headers: headerRows(connector?.config.headers),
    payloadTemplate: connector
      ? JSON.stringify(connector.config.payloadTemplate ?? {}, null, 2)
      : DEFAULT_PAYLOAD,
  };
}

type ConnectorFormState = ReturnType<typeof connectorFormState>;

function CodeEditor({
  value,
  onChange,
  language = "JSON",
  onFormat,
}: {
  value: string;
  onChange: (value: string) => void;
  language?: string;
  onFormat?: () => void;
}) {
  const lines = Math.max(8, value.split("\n").length);
  return (
    <div className="overflow-hidden rounded-md border border-gray-300 bg-gray-50">
      <div className="flex h-9 items-center justify-between border-b border-gray-200 px-3">
        <span className="rounded bg-gray-200 px-2 py-0.5 text-[11px] text-gray-600">
          {language}
        </span>
        <div className="flex items-center gap-3">
          {onFormat ? (
            <button type="button" onClick={onFormat} className="text-xs text-gray-600 hover:text-[#1F4B4A]">
              Format
            </button>
          ) : null}
          <button type="button" onClick={() => onChange(language === "JSON" ? DEFAULT_PAYLOAD : "")} className="text-xs text-gray-500 hover:text-gray-900">
            Reset
          </button>
        </div>
      </div>
      <div className="grid grid-cols-[38px_minmax(0,1fr)]">
        <div className="select-none border-r border-gray-200 py-3 text-right font-mono text-xs leading-[1.6] text-gray-400">
          {Array.from({ length: lines }, (_, index) => (
            <div key={index} className="pr-2">{index + 1}</div>
          ))}
        </div>
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
          className="min-h-[220px] resize-y bg-transparent p-3 font-mono text-[13px] leading-[1.6] text-gray-800 outline-none"
        />
      </div>
    </div>
  );
}

function JsonPanel({ value }: { value: unknown }) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? {}, null, 2);
  return (
    <div className="relative h-full overflow-auto bg-gray-50 p-4">
      <button type="button" onClick={() => void navigator.clipboard.writeText(text)} className="absolute right-3 top-3 rounded p-1.5 text-gray-500 hover:bg-gray-200" aria-label="Copy JSON">
        <Copy className="h-4 w-4" />
      </button>
      <pre className="overflow-x-auto whitespace-pre font-mono text-xs leading-[1.6] text-gray-800">{text}</pre>
    </div>
  );
}

const TABS: Array<{ id: EditorTab; label: string; icon: typeof Braces }> = [
  { id: "body", label: "Body", icon: Braces },
  { id: "headers", label: "Headers", icon: FileJson },
  { id: "authorization", label: "Authorization", icon: Shield },
  { id: "output", label: "Output parsing", icon: Code2 },
  { id: "throttling", label: "Throttling", icon: Gauge },
  { id: "general", label: "General", icon: Settings2 },
];

export function AiConnectorTester({
  initialConnectors,
  defaultProjectId = "default",
}: AiConnectorTesterProps) {
  const [connectors, setConnectors] = useState(initialConnectors);
  const [selectedId, setSelectedId] = useState(initialConnectors[0]?.id ?? "");
  const [form, setForm] = useState<ConnectorFormState>(() =>
    connectorFormState(initialConnectors[0], defaultProjectId),
  );
  const [activeTab, setActiveTab] = useState<EditorTab>("body");
  const [menuId, setMenuId] = useState<string | null>(null);
  const [authType, setAuthType] = useState<AuthType>("none");
  const [auth, setAuth] = useState({ key: "X-API-Key", value: "", location: "header", token: "", username: "", password: "" });
  const [showSecret, setShowSecret] = useState(false);
  const [payloadMode, setPayloadMode] = useState<"json" | "python">("json");
  const [sampleInput, setSampleInput] = useState(DEFAULT_SAMPLE_INPUT);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [responseOpen, setResponseOpen] = useState(false);
  const [responseTab, setResponseTab] = useState<PingView>("output");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TestEvalConnectorResult | null>(null);
  const [reachability, setReachability] = useState<Record<string, "success" | "error">>({});
  const selectedConnector = useMemo(
    () => connectors.find((connector) => connector.id === selectedId),
    [connectors, selectedId],
  );

  function updateForm<K extends keyof ConnectorFormState>(key: K, value: ConnectorFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function selectConnector(connector: EvalConnector) {
    setSelectedId(connector.id);
    setForm(connectorFormState(connector, defaultProjectId));
    setResult(null);
    setError(null);
    setMenuId(null);
  }

  function newConnector() {
    setSelectedId("");
    setForm(connectorFormState(undefined, defaultProjectId));
    setResult(null);
    setError(null);
    setActiveTab("body");
  }

  async function refreshConnectors() {
    const fresh = await fetchEvalConnectors(defaultProjectId === "default" ? undefined : defaultProjectId);
    setConnectors(fresh);
    const selected = fresh.find((connector) => connector.id === selectedId) ?? fresh[0];
    setSelectedId(selected?.id ?? "");
    setForm(connectorFormState(selected, defaultProjectId));
  }

  function buildInput(): CreateEvalConnectorInput {
    if (!form.name.trim()) throw new Error("Connector name is required.");
    if (!form.url.trim()) throw new Error("Connector URL is required.");
    const timeoutMs = Number(form.timeoutMs);
    const retries = Number(form.retries);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new Error(`Timeout must be between 1 and ${MAX_TIMEOUT_MS} ms.`);
    }
    if (!Number.isInteger(retries) || retries < 0) throw new Error("Retries must be zero or greater.");
    const headers = Object.fromEntries(form.headers.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value]));
    if (authType === "api-key" && auth.location === "header" && auth.key.trim()) headers[auth.key.trim()] = auth.value;
    if (authType === "bearer" && auth.token) headers.Authorization = `Bearer ${auth.token}`;
    if (authType === "basic" && (auth.username || auth.password)) headers.Authorization = `Basic ${btoa(`${auth.username}:${auth.password}`)}`;
    return {
      projectId: form.projectId.trim() || "default",
      name: form.name.trim(),
      config: {
        url: form.url.trim(),
        method: form.method,
        headers,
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
    try {
      const input = buildInput();
      const saved = selectedId
        ? await updateEvalConnector(selectedId, input)
        : await createEvalConnector(input);
      setConnectors((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      setSelectedId(saved.id);
      setForm(connectorFormState(saved, defaultProjectId));
      return saved;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to save connector.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function runTest(targetId = selectedId) {
    setTesting(true);
    setError(null);
    try {
      let connectorId = targetId;
      if (!connectorId) connectorId = (await saveConnector())?.id ?? "";
      if (!connectorId) return;
      const response = await testEvalConnector(connectorId, {
        input: parseJsonObject(sampleInput, "Sample input"),
        metadata: { source: "connector-test-ui" },
      });
      setResult(response);
      setReachability((current) => ({ ...current, [connectorId]: "success" }));
      setResponseOpen(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Connector test failed.");
      if (targetId) setReachability((current) => ({ ...current, [targetId]: "error" }));
      setResponseOpen(true);
    } finally {
      setTesting(false);
    }
  }

  async function duplicateConnector(connector: EvalConnector) {
    const duplicate = await createEvalConnector({
      projectId: connector.projectId,
      name: `${connector.name} copy`,
      config: connector.config,
    });
    setConnectors((current) => [duplicate, ...current]);
    selectConnector(duplicate);
  }

  const SectionIntro = ({ title, children }: { title: string; children: string }) => (
    <div>
      <h2 className="text-sm font-medium text-gray-900">{title}</h2>
      <p className="mt-1 max-w-[480px] text-[13px] leading-[1.6] text-gray-500">{children}</p>
    </div>
  );
  const TabActions = () => (
    <div className="flex justify-end gap-2 border-t border-gray-200 pt-4">
      <Button variant="outline" onClick={() => setForm(connectorFormState(selectedConnector, defaultProjectId))} className="h-9 text-[13px]">Cancel</Button>
      <Button onClick={saveConnector} disabled={saving} className="h-9 bg-[#1F4B4A] text-[13px] text-white hover:bg-[#193F3E]">
        <Save className="mr-1.5 h-4 w-4" />{saving ? "Saving" : "Save"}
      </Button>
    </div>
  );

  return (
    <div className="relative grid h-[calc(100vh-104px)] min-h-[700px] grid-rows-[52px_minmax(0,1fr)] overflow-hidden rounded-lg border border-gray-200 bg-white">
      <header className="flex items-center justify-between border-b border-gray-200 px-4">
        <div className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="text-gray-500">Connectors</span><span className="text-gray-300">›</span>
          <span className="truncate font-medium text-gray-900">{form.name || "New connector"}</span>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => void refreshConnectors()} className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-300 text-gray-500 hover:bg-gray-100" aria-label="Refresh connectors">
            <RefreshCw className="h-4 w-4" />
          </button>
          <Button onClick={newConnector} className="h-9 bg-[#1F4B4A] px-3 text-[13px] text-white hover:bg-[#193F3E]"><Plus className="mr-1.5 h-4 w-4" />New connector</Button>
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[240px_minmax(0,1fr)]">
        <aside className="grid min-h-0 grid-rows-[44px_minmax(0,1fr)_40px] border-r border-gray-200">
          <div className="flex items-center border-b border-gray-200 px-4 text-[13px] font-medium text-gray-900">Connectors</div>
          <div className="min-h-0 overflow-auto">
            {connectors.map((connector) => {
              const selected = connector.id === selectedId;
              const state = reachability[connector.id];
              return (
                <div key={connector.id} className={cn("group relative flex h-12 items-center border-b border-gray-100", selected && "border-l-2 border-l-[#1F4B4A] bg-gray-50")}>
                  <button type="button" onClick={() => selectConnector(connector)} className="grid min-w-0 flex-1 grid-cols-[10px_minmax(0,1fr)] items-center gap-2 px-3 text-left">
                    <span className={cn("h-2 w-2 rounded-full", state === "success" ? "bg-emerald-500" : state === "error" ? "bg-red-500" : "bg-gray-300")} />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-gray-900">{connector.name}</span>
                      <span className="block truncate text-xs text-gray-500">{connector.config.url}</span>
                    </span>
                  </button>
                  <button type="button" onClick={() => setMenuId(menuId === connector.id ? null : connector.id)} className="mr-2 flex h-7 w-7 items-center justify-center rounded opacity-0 text-gray-500 hover:bg-gray-200 group-hover:opacity-100" aria-label={`Actions for ${connector.name}`}>
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                  {menuId === connector.id ? (
                    <div className="absolute right-2 top-10 z-30 w-32 rounded-md border border-gray-200 bg-white py-1 shadow-lg">
                      <button type="button" onClick={() => void runTest(connector.id)} className="w-full px-3 py-2 text-left text-xs hover:bg-gray-100">Test</button>
                      <button type="button" onClick={() => void duplicateConnector(connector)} className="w-full px-3 py-2 text-left text-xs hover:bg-gray-100">Duplicate</button>
                      <button type="button" disabled title="Connector deletion is not supported by the server yet" className="w-full px-3 py-2 text-left text-xs text-red-400">Delete</button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          <button type="button" onClick={newConnector} className="border-t border-gray-200 px-4 text-left text-[13px] text-[#1F4B4A] hover:bg-gray-50">+ New connector</button>
        </aside>

        <main className="relative grid min-h-0 grid-rows-[52px_42px_minmax(0,1fr)_36px]">
          <div className="flex items-center gap-3 border-b border-gray-200 px-4">
            <div className="flex h-10 min-w-0 flex-1 overflow-hidden rounded-md border border-gray-300 bg-white focus-within:border-2 focus-within:border-[#1F4B4A] focus-within:ring-[3px] focus-within:ring-[#1F4B4A]/15">
              <select value={form.method} onChange={(event) => updateForm("method", event.target.value as EvalHttpMethod)} className="w-24 border-r border-gray-200 bg-white px-3 text-[13px] font-medium outline-none">
                {METHODS.map((method) => <option key={method}>{method}</option>)}
              </select>
              <input value={form.url} onChange={(event) => updateForm("url", event.target.value)} placeholder="https://" className="min-w-0 flex-1 px-3 font-mono text-[13px] outline-none" />
            </div>
            <Button variant="outline" onClick={() => void runTest()} disabled={testing} className="h-9 text-[13px]"><Play className="mr-1.5 h-4 w-4" />{testing ? "Pinging" : "Ping"}</Button>
            <Button onClick={saveConnector} disabled={saving} className="h-9 bg-[#1F4B4A] text-[13px] text-white hover:bg-[#193F3E]">Save</Button>
          </div>

          <nav className="flex items-end gap-1 overflow-x-auto border-b border-gray-200 px-4">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" onClick={() => setActiveTab(id)} className={cn("flex h-full shrink-0 items-center gap-1.5 border-b-2 px-3 text-[13px]", activeTab === id ? "border-[#1F4B4A] text-gray-900" : "border-transparent text-gray-500 hover:text-gray-900")}>
                <Icon className="h-3.5 w-3.5" />{label}
              </button>
            ))}
          </nav>

          <div className="min-h-0 overflow-auto p-5 pb-10">
            {activeTab === "body" ? (
              <div className="space-y-5">
                <div className="grid gap-8 lg:grid-cols-[40%_60%]">
                  <SectionIntro title="Payload template">Define the request body sent to your AI application. Input variables use double braces.</SectionIntro>
                  <div>
                    <CodeEditor value={form.payloadTemplate} onChange={(value) => updateForm("payloadTemplate", value)} onFormat={() => updateForm("payloadTemplate", JSON.stringify(parseJson(form.payloadTemplate, "Payload template"), null, 2))} />
                    <div className="mt-3 flex items-center gap-2">
                      <span className="text-xs text-gray-500">Mode</span>
                      {(["json", "python"] as const).map((mode) => <button key={mode} type="button" onClick={() => setPayloadMode(mode)} className={cn("rounded-full border px-3 py-1.5 text-xs", payloadMode === mode ? "border-[#1F4B4A] bg-accent-soft text-[#1F4B4A]" : "border-gray-300 text-gray-600")}>{mode === "json" ? "JSON payload" : "Python transformer"}</button>)}
                    </div>
                  </div>
                </div>
                <TabActions />
              </div>
            ) : null}

            {activeTab === "headers" ? (
              <div className="space-y-5">
                <div className="grid gap-8 lg:grid-cols-[40%_60%]">
                  <SectionIntro title="Custom headers">Add headers included with every request to this connector.</SectionIntro>
                  <div>
                    {form.headers.length ? form.headers.map((row) => (
                      <div key={row.id} className="mb-2 grid grid-cols-[1fr_1fr_36px] gap-2">
                        <input value={row.key} onChange={(event) => updateForm("headers", form.headers.map((item) => item.id === row.id ? { ...item, key: event.target.value } : item))} placeholder="Key" className={fieldClass} />
                        <input value={row.value} onChange={(event) => updateForm("headers", form.headers.map((item) => item.id === row.id ? { ...item, value: event.target.value } : item))} placeholder="Value" className={fieldClass} />
                        <button type="button" onClick={() => updateForm("headers", form.headers.filter((item) => item.id !== row.id))} className="flex h-10 items-center justify-center rounded-md text-gray-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    )) : <div className="py-10 text-center text-[13px] text-gray-500">No custom headers added yet</div>}
                    <button type="button" onClick={() => updateForm("headers", [...form.headers, { id: crypto.randomUUID(), key: "", value: "" }])} className="text-[13px] text-[#1F4B4A]">+ Add header</button>
                  </div>
                </div>
                <TabActions />
              </div>
            ) : null}

            {activeTab === "authorization" ? (
              <div className="space-y-6">
                <div className="flex flex-wrap gap-2">{(["none", "api-key", "bearer", "basic"] as AuthType[]).map((type) => <button key={type} type="button" onClick={() => setAuthType(type)} className={cn("rounded-full border px-3 py-1.5 text-[13px] capitalize", authType === type ? "border-[#1F4B4A] bg-accent-soft text-[#1F4B4A]" : "border-gray-300 text-gray-600")}>{type.replace("-", " ")}</button>)}</div>
                {authType === "api-key" ? <div className="grid max-w-2xl gap-3 md:grid-cols-3"><input value={auth.key} onChange={(event) => setAuth({ ...auth, key: event.target.value })} placeholder="Key name" className={fieldClass} /><input value={auth.value} onChange={(event) => setAuth({ ...auth, value: event.target.value })} placeholder="Value" className={fieldClass} /><select value={auth.location} onChange={(event) => setAuth({ ...auth, location: event.target.value })} className={fieldClass}><option value="header">Header</option><option value="query">Query parameter</option></select></div> : null}
                {authType === "bearer" ? <div className="relative max-w-xl"><input type={showSecret ? "text" : "password"} value={auth.token} onChange={(event) => setAuth({ ...auth, token: event.target.value })} placeholder="Bearer token" className={cn(fieldClass, "pr-10")} /><button type="button" onClick={() => setShowSecret(!showSecret)} className="absolute right-3 top-3 text-gray-400">{showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div> : null}
                {authType === "basic" ? <div className="grid max-w-2xl gap-3 md:grid-cols-2"><input value={auth.username} onChange={(event) => setAuth({ ...auth, username: event.target.value })} placeholder="Username" className={fieldClass} /><input type="password" value={auth.password} onChange={(event) => setAuth({ ...auth, password: event.target.value })} placeholder="Password" className={fieldClass} /></div> : null}
                <TabActions />
              </div>
            ) : null}

            {activeTab === "output" ? (
              <div className="space-y-4">
                {[
                  ["Actual output", "Extract the primary answer returned by the AI application.", "responsePath"],
                  ["Retrieval context", "Extract retrieved documents or supporting context.", "retrievalPath"],
                  ["Tool calls", "Extract tool invocations emitted by the application.", "toolCallsPath"],
                ].map(([title, description, key]) => (
                  <details key={key} open className="rounded-md border border-gray-200">
                    <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-gray-900">{title}</summary>
                    <div className="grid gap-8 border-t border-gray-200 p-4 lg:grid-cols-[40%_60%]">
                      <p className="text-[13px] leading-[1.6] text-gray-500">{description}</p>
                      <div>
                        <div className="mb-3 flex gap-4 text-xs"><span className="border-b-2 border-[#1F4B4A] pb-2 text-gray-900">JSON key path</span><span className="pb-2 text-gray-500">Transformer</span></div>
                        <input value={String(form[key as keyof ConnectorFormState])} onChange={(event) => updateForm(key as "responsePath" | "retrievalPath" | "toolCallsPath", event.target.value)} placeholder="e.g. results.0.answer" className={fieldClass} />
                        <div className="mt-3 flex justify-end gap-2"><Button variant="outline" className="h-8 text-xs">Cancel</Button><Button onClick={saveConnector} className="h-8 bg-[#1F4B4A] text-xs text-white">Save</Button></div>
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            ) : null}

            {activeTab === "throttling" ? (
              <div className="divide-y divide-gray-200">
                {[
                  ["Request timeout (ms)", "Maximum wait before the platform considers the call failed.", "timeoutMs"],
                  ["Max concurrent requests", "Parallel requests allowed during evaluation runs.", "concurrency"],
                  ["Max retries", "Retry attempts before marking the call as failed.", "retries"],
                ].map(([title, description, key]) => (
                  <div key={key} className="grid gap-8 py-5 lg:grid-cols-[40%_60%]">
                    <SectionIntro title={title}>{description}</SectionIntro>
                    <div><input type="number" value={String(form[key as keyof ConnectorFormState])} onChange={(event) => updateForm(key as "timeoutMs" | "concurrency" | "retries", event.target.value)} className={fieldClass} /><div className="mt-3 flex justify-end gap-2"><Button variant="outline" className="h-8 text-xs">Cancel</Button><Button onClick={saveConnector} className="h-8 bg-[#1F4B4A] text-xs text-white">Save</Button></div></div>
                  </div>
                ))}
              </div>
            ) : null}

            {activeTab === "general" ? (
              <div className="mx-auto max-w-3xl space-y-4">
                <label className="block"><span className="mb-1.5 block text-[13px] text-gray-700">Connector name</span><input value={form.name} onChange={(event) => updateForm("name", event.target.value)} className={fieldClass} /></label>
                <label className="block"><span className="mb-1.5 block text-[13px] text-gray-700">Project association</span><select value={form.projectId} onChange={(event) => updateForm("projectId", event.target.value)} className={fieldClass}><option value="default">Default</option><option value={form.projectId}>{form.projectId}</option></select></label>
                <label className="block"><span className="mb-1.5 block text-[13px] text-gray-700">Description (optional)</span><textarea rows={3} value={form.description} onChange={(event) => updateForm("description", event.target.value)} className={cn(fieldClass, "h-auto py-2")} /></label>
                <TabActions />
              </div>
            ) : null}
          </div>

          <section className={cn("absolute inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white transition-all", responseOpen ? "h-60" : "h-9")}>
            <div className="flex h-9 items-center justify-between px-4 hover:bg-gray-50">
              <div className="flex items-center gap-2"><button type="button" onClick={() => setResponseOpen(!responseOpen)} className="text-[13px] font-medium">Response</button>{result ? <span className="rounded bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">200 OK</span> : error ? <span className="rounded bg-red-50 px-2 py-0.5 text-[11px] text-red-700">500 Error</span> : null}<button type="button" onClick={() => setSampleOpen(true)} className="ml-2 text-xs text-[#1F4B4A]">Edit sample input</button></div>
              <button type="button" onClick={() => setResponseOpen(!responseOpen)} aria-label={responseOpen ? "Collapse response" : "Expand response"}><ChevronDown className={cn("h-4 w-4 transition", responseOpen && "rotate-180")} /></button>
            </div>
            {responseOpen ? <div className="grid h-[204px] grid-rows-[36px_minmax(0,1fr)] border-t border-gray-200"><div className="flex items-end gap-2 px-4">{(["output", "request", "response"] as PingView[]).map((tab) => <button key={tab} type="button" onClick={() => setResponseTab(tab)} className={cn("h-full border-b-2 px-3 text-xs capitalize", responseTab === tab ? "border-[#1F4B4A] text-gray-900" : "border-transparent text-gray-500")}>{tab}</button>)}</div>{error && !result ? <div className="p-4 text-[13px] text-red-700">{error}</div> : <JsonPanel value={responseTab === "output" ? result?.output : responseTab === "request" ? result?.request : result?.response} />}</div> : null}
          </section>
        </main>
      </div>

      {sampleOpen ? (
        <div className="absolute inset-0 z-50 bg-gray-950/20" onClick={() => setSampleOpen(false)}>
          <aside className="absolute inset-y-0 right-0 w-[460px] border-l border-gray-200 bg-white" onClick={(event) => event.stopPropagation()}>
            <div className="flex h-14 items-center justify-between border-b border-gray-200 px-4"><h2 className="text-sm font-medium">Test input</h2><div className="flex items-center gap-2"><Button onClick={() => void runTest()} className="h-8 bg-[#1F4B4A] text-xs text-white"><Play className="mr-1.5 h-3.5 w-3.5" />Run test</Button><button type="button" onClick={() => setSampleOpen(false)} className="p-1 text-gray-500"><X className="h-4 w-4" /></button></div></div>
            <div className="p-4"><CodeEditor value={sampleInput} onChange={setSampleInput} onFormat={() => setSampleInput(JSON.stringify(parseJson(sampleInput, "Sample input"), null, 2))} /></div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
