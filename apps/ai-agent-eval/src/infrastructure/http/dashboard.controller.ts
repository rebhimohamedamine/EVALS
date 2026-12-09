import { Hono, type Context } from "hono";
import postgres from "postgres";
import type { GetTraceUseCase } from "../../application/use-cases/get-trace.use-case";
import type { ListTracesUseCase } from "../../application/use-cases/list-traces.use-case";
import { TraceNotFoundError } from "../../application/errors";
import type { Trace, StepType, TraceId } from "../../domain/trace";
import {
  DatabaseConnectivityError,
  isTransientDbError,
} from "../persistence/db-retry";
import {
  ProjectAccessDeniedError,
} from "../persistence/project-scope";
import { AuthService, ForbiddenError } from "../../application/auth.service";
import type { AuthenticatedIdentity } from "../../domain/user";
import type { AuthVariables } from "./auth.middleware";
import { subscribeDashboardEvents } from "../events/dashboard-event-bus";
import { readTraceCostUsd } from "../../application/enrichment/cost-enrichment";
import { loadProjectListMetadata } from "../persistence/project-list-metadata";
import { getClickHouseClient } from "../clickhouse/client";
import { listProjectStatsFromClickHouse } from "../clickhouse/clickhouse-project-stats";
import {
  countProjectSpansFromClickHouse,
  listProjectSpansFromClickHouse,
} from "../clickhouse/list-project-spans";
import { expandProjectIdsForQuery } from "../persistence/project-id-aliases";
import { streamSSE } from "hono/streaming";
import { MetricRegistry } from "../../domain/registries/metric.registry";

// ─── Types matching the dashboard's expected wire format ─────────────────────

type DashboardSpan = {
  spanId: string;
  parentSpanId: string | null;
  operationName: string;
  startTimeUs: number;
  durationMs: number;
  status: "ok" | "error";
  attributes: Record<string, string>;
  events: Array<{ name: string; timestamp: string; message?: string }>;
};

type DashboardTraceListItem = {
  traceId: string;
  conversationId: string;
  conversationSlug: string;
  startTime: string;
  inputValue: string;
  outputValue: string;
  model: string;
  spanCount: number;
  durationMs: number;
  status: "ok" | "error";
  tokens: { total: number; prompt?: number; completion?: number };
  cost: { usd: number | null };
  toolCalls: string[];
};

type DashboardTraceDetail = {
  traceId: string;
  spanCount: number;
  rootOperation: string;
  spans: DashboardSpan[];
};

type DashboardProjectItem = {
  projectId: string;
  name: string;
  traceCount: number;
  experimentCount: number;
  owner: string | null;
  lastActive: string | null;
  bookmarked: boolean;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseLookback(lookback: string): number | null {
  if (lookback === 'all') return null;

  const m = lookback.match(/^(\d+)(m|h|d)$/);
  if (!m) return 14 * 86_400_000;
  const n = Number(m[1]);
  if (m[2] === 'm') return n * 60_000;
  if (m[2] === 'h') return n * 3_600_000;
  if (m[2] === 'd') return n * 86_400_000;
  return 14 * 86_400_000;
}

function stringify(v: unknown): string {
  if (v == null) return "";
  return typeof v === "string" ? v : JSON.stringify(v, null, 2);
}

function formatProjectName(projectId: string): string {
  const cleaned = projectId.trim();
  if (!cleaned) return "Untitled Project";
  return cleaned
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeProjectId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const STEP_KIND: Record<StepType, string> = {
  llm_call: "llm",
  tool_call: "tool",
  retrieval: "retriever",
  reasoning: "agent",
  custom: "agent",
};

// ─── Domain → Dashboard adapters ─────────────────────────────────────────────

function toListItem(trace: Trace): DashboardTraceListItem {
  const convId = String(
    trace.conversationId ??
      trace.metadata["conversationId"] ??
      trace.metadata["conversationSlug"] ??
      trace.id,
  );
  const convSlug = String(trace.metadata["conversationSlug"] ?? convId);
  const hasStepError = trace.steps.some((s) => s.error !== null);
  return {
    traceId: trace.id,
    conversationId: convId,
    conversationSlug: convSlug,
    startTime: trace.startedAt.toISOString(),
    inputValue: stringify(trace.input),
    outputValue: stringify(trace.output),
    model: trace.modelName,
    spanCount:
      typeof trace.metadata["spanCount"] === "number"
        ? trace.metadata["spanCount"]
        : trace.steps.length + 1,
    durationMs: trace.totalLatencyMs,
    status: trace.status === "failed" || hasStepError ? "error" : "ok",
    tokens: {
      total: trace.totalTokenUsage.totalTokens,
      prompt: trace.totalTokenUsage.promptTokens,
      completion: trace.totalTokenUsage.completionTokens,
    },
    cost: { usd: readTraceCostUsd(trace) },
    toolCalls: extractToolCallNames(trace),
  };
}

function extractToolCallNames(trace: Trace): string[] {
  const fromSteps = trace.steps
    .filter((step) => step.type === "tool_call")
    .map((step) => step.name)
    .filter((name) => name.trim().length > 0);
  if (fromSteps.length > 0) return fromSteps;

  const meta = trace.metadata["toolCalls"];
  if (Array.isArray(meta)) {
    return meta.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
  }
  return [];
}

function toSpanDetail(trace: Trace): DashboardTraceDetail {
  const rootSpan: DashboardSpan = {
    spanId: trace.id,
    parentSpanId: null,
    operationName: "agent.run",
    startTimeUs: trace.startedAt.getTime() * 1000,
    durationMs: Math.max(
      1,
      (trace.endedAt ?? new Date()).getTime() - trace.startedAt.getTime(),
    ),
    status: trace.status === "failed" ? "error" : "ok",
    attributes: {
      "openinference.span.kind": "agent",
      "agent.id": trace.projectId,
      "llm.model_name": trace.modelName,
      "agent.version": trace.agentVersion,
      "input.value": stringify(trace.input),
      "output.value": stringify(trace.output),
    },
    events: trace.error
      ? [
          {
            name: 'error',
            timestamp: (trace.endedAt ?? trace.startedAt).toISOString(),
            message: trace.error,
          },
        ]
      : [],
  };
  if (trace.error) rootSpan.attributes['error.message'] = trace.error;

  const orderedSteps = [...trace.steps].sort(
    (a, b) => a.sequence - b.sequence,
  );

  const stepSpans: DashboardSpan[] = orderedSteps.map((step) => {
    const operationName =
      step.type === "llm_call"
        ? "llm.call"
        : step.type === "tool_call"
          ? `tool.${step.name}`
          : step.type === "retrieval"
            ? `retrieval.${step.name}`
            : step.name;

    const normalizedDurationMs =
      step.type === "custom" && step.name === "query"
        ? 1
        : Math.max(1, Math.round(step.latencyMs));
    const startTimeUs = step.startedAt.getTime() * 1000;

    const customKind =
      step.type === 'custom' && (step.name === 'datasources' || step.name === 'tools')
        ? 'retriever'
        : STEP_KIND[step.type] ?? 'chain';
    const attributes: Record<string, string> = {
      "openinference.span.kind": customKind,
      "input.value": stringify(step.input),
      "output.value": stringify(step.output),
    };
    if (step.type === "llm_call") attributes["llm.model_name"] = step.name;
    if (step.tokenUsage) {
      attributes['llm.token_count.prompt'] = String(step.tokenUsage.promptTokens);
      attributes['llm.token_count.completion'] = String(step.tokenUsage.completionTokens);
      attributes['llm.token_count.total'] = String(step.tokenUsage.totalTokens);
    }
    if (step.artifacts && step.artifacts.length > 0) {
      attributes["artifacts"] = JSON.stringify(step.artifacts);
    }
    for (const [k, v] of Object.entries(step.metadata)) attributes[k] = String(v);
    if (step.error) attributes['error.message'] = step.error;

    return {
      spanId: step.id,
      parentSpanId: step.parentId ?? trace.id,
      operationName,
      startTimeUs,
      durationMs: normalizedDurationMs,
      status: step.error ? "error" : "ok",
      attributes,
      events: step.error
        ? [{ name: "error", timestamp: step.endedAt.toISOString(), message: step.error }]
        : [],
    };
  });

  return {
    traceId: trace.id,
    spanCount: stepSpans.length + 1,
    rootOperation: trace.projectId,
    spans: [rootSpan, ...stepSpans],
  };
}

function toProjectItems(traces: Trace[]): DashboardProjectItem[] {
  const byProject = new Map<string, { traceCount: number; lastActiveMs: number | null }>();

  for (const trace of traces) {
    const projectId = trace.projectId?.trim() || "unknown";
    const activeMs = trace.startedAt.getTime();
    const existing = byProject.get(projectId);
    if (!existing) {
      byProject.set(projectId, { traceCount: 1, lastActiveMs: activeMs });
      continue;
    }
    existing.traceCount += 1;
    if (existing.lastActiveMs == null || activeMs > existing.lastActiveMs) {
      existing.lastActiveMs = activeMs;
    }
  }

  return Array.from(byProject.entries())
    .map(([projectId, data]) => ({
      projectId,
      name: formatProjectName(projectId),
      traceCount: data.traceCount,
      experimentCount: 0,
      owner: null,
      lastActive: data.lastActiveMs == null ? null : new Date(data.lastActiveMs).toISOString(),
      bookmarked: false,
    }))
    .sort((a, b) => {
      const aMs = a.lastActive ? Date.parse(a.lastActive) : 0;
      const bMs = b.lastActive ? Date.parse(b.lastActive) : 0;
      return bMs - aMs;
    });
}

// ─── Dashboard HTML ───────────────────────────────────────────────────────────

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Qwery · Tracing</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet"/>
<style>
*{margin:0;padding:0;box-sizing:border-box}
:root{
  --bg:#f4f7fb;--bg-card:#ffffff;--bg-elevated:#eef3f9;--bg-hover:#e7edf6;--bg-active:#dde7f4;
  --border:#ced9e8;--border-hover:#afc1d8;--border-focus:#2563eb;
  --text:#0f172a;--text-secondary:#334155;--text-muted:#64748b;
  --accent:#1d4ed8;--accent-light:#1e40af;--accent-dim:rgba(29,78,216,.08);--accent-glow:rgba(29,78,216,.18);
  --green:#15803d;--green-dim:rgba(21,128,61,.1);
  --red:#b91c1c;--red-dim:rgba(185,28,28,.1);
  --amber:#a16207;--amber-dim:rgba(161,98,7,.1);
  --blue:#1d4ed8;--blue-dim:rgba(29,78,216,.1);
  --purple:#6d28d9;--purple-dim:rgba(109,40,217,.1);
  --pink:#be185d;--pink-dim:rgba(190,24,93,.1);
  --cyan:#0e7490;--cyan-dim:rgba(14,116,144,.1);
  --mono:'JetBrains Mono','SF Mono',monospace;--sans:'Inter',system-ui,-apple-system,sans-serif;
  --radius:10px;--radius-sm:6px;--shadow:0 8px 24px rgba(15,23,42,.08),0 1px 2px rgba(15,23,42,.05);
}
html{font-size:14px}
body{font-family:var(--sans);background:var(--bg);color:var(--text);display:flex;min-height:100vh;-webkit-font-smoothing:antialiased;line-height:1.5}
a{color:var(--accent-light);text-decoration:none;transition:color .15s}
a:hover{color:#2563eb}
::selection{background:var(--accent);color:#fff}
::-webkit-scrollbar{width:6px;height:6px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:var(--border);border-radius:3px}
::-webkit-scrollbar-thumb:hover{background:var(--border-hover)}
.sidebar{width:56px;background:var(--bg-card);border-right:1px solid var(--border);display:flex;flex-direction:column;align-items:center;padding:14px 0;position:fixed;top:0;left:0;height:100vh;z-index:100}
.sidebar-logo{width:32px;height:32px;border-radius:8px;background:linear-gradient(135deg,#1d4ed8,#14b8a6);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:800;color:#fff;margin-bottom:20px;letter-spacing:-.3px}
.sidebar-nav{display:flex;flex-direction:column;gap:4px}
.nav-btn{width:38px;height:38px;border-radius:8px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:var(--text-muted);position:relative;border:none;background:none;transition:all .15s}
.nav-btn:hover{background:var(--bg-hover);color:var(--text-secondary)}
.nav-btn.active{background:var(--accent-dim);color:var(--accent)}
.nav-btn svg{width:18px;height:18px}
.nav-btn .tooltip{position:absolute;left:48px;background:var(--bg-elevated);color:var(--text);padding:5px 10px;border-radius:var(--radius-sm);font-size:11px;font-weight:500;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .15s;border:1px solid var(--border);box-shadow:var(--shadow);z-index:200}
.nav-btn:hover .tooltip{opacity:1}
.sidebar-footer{margin-top:auto;display:flex;flex-direction:column;gap:6px;align-items:center}
.sidebar-footer select,.sidebar-footer button{width:40px;background:var(--bg-elevated);border:1px solid var(--border);color:var(--text-secondary);border-radius:var(--radius-sm);font-family:var(--sans);font-size:10px;cursor:pointer;transition:all .15s}
.sidebar-footer select{padding:3px 1px;text-align:center}
.sidebar-footer button{height:28px;font-size:12px}
.sidebar-footer select:hover,.sidebar-footer button:hover{border-color:var(--border-hover);color:var(--text)}
body[data-theme='legacy']{
  --bg:#ffffff;--bg-card:#f8f8f8;--bg-elevated:#f0f0f0;--bg-hover:#ebebeb;--bg-active:#e0e0e0;
  --border:#d4d4d4;--border-hover:#b0b0b0;--border-focus:#111111;
  --text:#111111;--text-secondary:#444444;--text-muted:#888888;
  --accent:#111111;--accent-light:#333333;--accent-dim:rgba(0,0,0,.06);--accent-glow:rgba(0,0,0,.15);
  --green:#1a7a4a;--green-dim:rgba(26,122,74,.08);
  --red:#c0392b;--red-dim:rgba(192,57,43,.08);
  --amber:#7a5c00;--amber-dim:rgba(122,92,0,.08);
  --blue:#1a4a7a;--blue-dim:rgba(26,74,122,.08);
  --purple:#4a1a7a;--purple-dim:rgba(74,26,122,.08);
  --pink:#7a1a4a;--pink-dim:rgba(122,26,74,.08);
  --cyan:#1a6a7a;--cyan-dim:rgba(26,106,122,.08);
  --shadow:0 2px 8px rgba(0,0,0,.08),0 0 1px rgba(0,0,0,.12);
}
body[data-theme='legacy'] .sidebar-logo{background:#111111}
body[data-theme='legacy'] .live-badge::before{background:var(--green)}
body[data-theme='legacy'] a:hover{color:#a5b4fc}
.content{margin-left:56px;flex:1;padding:20px 24px;min-height:100vh}
.page-header{margin-bottom:20px}
.page-title-row{display:flex;align-items:center;gap:10px;margin-bottom:2px}
.page-title{font-size:20px;font-weight:700;letter-spacing:-.4px}
.live-badge{font-size:9px;font-weight:700;color:var(--green);background:var(--green-dim);border:1px solid rgba(16,185,129,.2);padding:2px 8px;border-radius:20px;letter-spacing:.5px;text-transform:uppercase;display:flex;align-items:center;gap:4px}
.live-badge::before{content:'';width:5px;height:5px;border-radius:50%;background:var(--green);animation:pulse 2s infinite}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}
.page-subtitle{font-size:12px;color:var(--text-muted)}
.tabs{display:flex;gap:0;margin-bottom:16px;border-bottom:1px solid var(--border)}
.tab{padding:8px 16px;font-size:12px;font-weight:600;cursor:pointer;color:var(--text-muted);border-bottom:2px solid transparent;transition:all .15s}
.tab:hover{color:var(--text-secondary)}
.tab.active{color:var(--accent);border-bottom-color:var(--accent)}
.tab-content{display:none}.tab-content.active{display:block}
.breadcrumb{font-size:11px;color:var(--text-muted);margin-bottom:10px;display:flex;align-items:center;gap:5px}
.breadcrumb a{font-weight:500}
.breadcrumb .sep{color:var(--text-muted);font-size:10px}
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:16px}
.stat-card{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius);padding:14px 16px;transition:all .2s}
.stat-card:hover{border-color:var(--border-hover);transform:translateY(-1px);box-shadow:var(--shadow)}
.stat-value{font-size:20px;font-weight:700;letter-spacing:-.3px}
.stat-label{font-size:10px;color:var(--text-muted);margin-top:2px;text-transform:uppercase;letter-spacing:.6px;font-weight:600}
.data-table{width:100%;border-collapse:separate;border-spacing:0;background:var(--bg-card);border-radius:var(--radius);overflow:hidden;border:1px solid var(--border)}
.data-table th{background:var(--bg);color:var(--text-muted);font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.6px;padding:10px 14px;text-align:left;white-space:nowrap;border-bottom:1px solid var(--border)}
.data-table td{padding:10px 14px;border-top:1px solid var(--border);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px;transition:background .1s}
.data-table tr{cursor:pointer}
.data-table tbody tr:hover td{background:var(--bg-hover)}
.mono{font-family:var(--mono);font-size:11px;color:var(--text-secondary)}
.badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:20px;font-size:10px;font-weight:600;letter-spacing:.3px}
.badge-ok{background:var(--green-dim);color:var(--green);border:1px solid rgba(16,185,129,.15)}
.badge-err{background:var(--red-dim);color:var(--red);border:1px solid rgba(239,68,68,.15)}
.badge-tool{background:var(--blue-dim);color:var(--blue);border:1px solid rgba(59,130,246,.15);margin:0 1px}
.panel-overlay{position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,.5);z-index:999;display:none;backdrop-filter:blur(4px)}
.panel-overlay.open{display:block}
.panel{position:fixed;top:0;right:0;width:56%;max-width:820px;height:100vh;background:var(--bg);border-left:1px solid var(--border);overflow-y:auto;transform:translateX(100%);transition:transform .3s cubic-bezier(.4,0,.2,1);z-index:1000}
.panel.open{transform:translateX(0)}
.panel-header{position:sticky;top:0;background:rgba(255,255,255,.94);backdrop-filter:blur(16px);border-bottom:1px solid var(--border);padding:16px 20px;z-index:10}
.panel-header-row{display:flex;justify-content:space-between;align-items:center}
.panel-header h2{font-size:16px;font-weight:700;letter-spacing:-.2px}
.panel-close{background:var(--bg-elevated);border:1px solid var(--border);color:var(--text-muted);width:28px;height:28px;border-radius:var(--radius-sm);cursor:pointer;font-size:13px;display:flex;align-items:center;justify-content:center;transition:all .15s}
.panel-close:hover{background:var(--bg-hover);color:var(--text);border-color:var(--border-hover)}
.panel-meta{font-size:11px;color:var(--text-muted);margin-top:4px;display:flex;gap:10px}
.panel-meta span{display:flex;align-items:center;gap:3px}
.panel-body{padding:16px 20px 24px}
.panel-tabs{display:flex;gap:0;border-bottom:1px solid var(--border);margin-bottom:16px}
.panel-tab{padding:8px 14px;font-size:11px;font-weight:600;cursor:pointer;color:var(--text-muted);border-bottom:2px solid transparent;transition:all .15s;text-transform:uppercase;letter-spacing:.4px}
.panel-tab:hover{color:var(--text-secondary)}
.panel-tab.active{color:var(--accent);border-bottom-color:var(--accent)}
.panel-tab-content{display:none}.panel-tab-content.active{display:block}
.waterfall{font-size:0}
.wf-ruler{display:flex;justify-content:space-between;margin:0 0 6px 180px;padding-right:60px}
.wf-tick{font-size:9px;color:var(--text-muted);font-family:var(--mono);font-weight:500}
.wf-row{display:flex;align-items:center;height:30px;border-radius:var(--radius-sm);cursor:pointer;transition:background .1s;padding:0 0 0 4px}
.wf-row:hover{background:var(--bg-hover)}
.wf-row.selected{background:var(--bg-active)}
.wf-label{display:flex;align-items:center;gap:6px;width:176px;min-width:176px;padding-right:8px}
.wf-dot{width:7px;height:7px;border-radius:3px;flex-shrink:0}
.wf-name{font-size:11px;font-weight:500;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:var(--sans)}
.wf-track{flex:1;height:20px;position:relative;background:var(--bg-card);border-radius:4px;overflow:visible}
.wf-bar{height:100%;border-radius:4px;min-width:3px;position:absolute;top:0;display:flex;align-items:center;justify-content:center;overflow:hidden;transition:opacity .15s}
.wf-bar-label{font-size:8px;font-weight:600;color:rgba(255,255,255,.9);font-family:var(--mono);white-space:nowrap;padding:0 4px}
.wf-dur{font-size:10px;color:var(--text-muted);width:60px;min-width:60px;text-align:right;font-family:var(--mono);font-weight:500;padding-left:6px}
.graph-container{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius);overflow:auto;padding:20px;min-height:240px}
.graph-container svg{display:block;margin:0 auto}
.gnode{cursor:pointer}
.gnode rect{transition:all .15s}
.gnode:hover rect{filter:brightness(1.2)}
.gnode.selected rect{stroke-width:2.5;filter:brightness(1.1)}
.gnode text{font-family:var(--sans);font-size:11px;font-weight:600;fill:var(--text)}
.gnode .gdur{font-family:var(--mono);font-size:9px;font-weight:500;fill:var(--text-muted)}
.gedge{fill:none;stroke-width:1.5}
.detail-section{margin-bottom:16px}
.detail-title{font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px;display:flex;align-items:center;gap:6px}
.detail-table{width:100%;border-collapse:separate;border-spacing:0;background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-sm);overflow:hidden}
.detail-table td{padding:6px 10px;font-size:11px;border-top:1px solid var(--border)}
.detail-table tr:first-child td{border-top:none}
.detail-table td:first-child{color:var(--text-muted);font-weight:500;width:140px;white-space:nowrap;background:var(--bg)}
.detail-table td:last-child{word-break:break-all;white-space:pre-wrap;font-family:var(--mono);color:var(--text-secondary);font-size:11px}
.code-block{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-sm);padding:10px 12px;font-size:11px;line-height:1.6;white-space:pre-wrap;word-break:break-word;font-family:var(--mono);max-height:200px;overflow-y:auto;color:var(--text-secondary);margin-top:4px}
.io-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}
.io-actions{display:flex;gap:6px}
.io-toggle{background:var(--bg-elevated);border:1px solid var(--border);color:var(--text-secondary);border-radius:var(--radius-sm);font-size:10px;font-weight:600;padding:2px 8px;cursor:pointer;transition:all .15s}
.io-toggle:disabled{opacity:.5;cursor:not-allowed}
.io-toggle:hover{border-color:var(--border-hover);color:var(--text)}
.io-label{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.5px}
.io-label.input{color:var(--blue)}.io-label.output{color:var(--green)}
.json-tree{background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius-sm);padding:8px 10px;margin-top:4px;font-family:var(--mono);font-size:11px;line-height:1.5;color:var(--text-secondary);max-height:200px;overflow:auto}
.json-node{margin-left:12px}
.json-item{margin:2px 0}
.json-key{color:var(--text)}
.json-string{color:var(--green)}
.json-number{color:var(--blue)}
.json-bool{color:var(--amber)}
.json-null{color:var(--text-muted)}
.io-label{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;margin-top:12px;margin-bottom:4px}
.io-label.input{color:var(--blue)}.io-label.output{color:var(--green)}
#loading{text-align:center;padding:60px;color:var(--text-muted)}
.empty-state{color:var(--text-muted);padding:48px 20px;text-align:center;font-size:12px}
.empty-state svg{margin-bottom:10px;opacity:.3}
</style>
</head>
<body>
<nav class="sidebar">
  <div class="sidebar-logo">Q</div>
  <div class="sidebar-nav">
    <button class="nav-btn active"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg><span class="tooltip">Tracing</span></button>
  </div>
  <div class="sidebar-footer">
    <select id="lb" title="Lookback"><option value="1h">1h</option><option value="6h">6h</option><option value="24h">24h</option><option value="7d">7d</option><option value="14d" selected>14d</option><option value="30d">30d</option><option value="all">all</option></select>
    <select id="lm" title="Limit"><option value="20">20</option><option value="50" selected>50</option><option value="100">100</option></select>
    <button onclick="load()" title="Refresh">&#8635;</button>
    <button id="theme-toggle" onclick="toggleTheme()" title="Switch to Current Style">NOW</button>
  </div>
</nav>
<div class="content">
  <div class="page-header">
    <div class="page-title-row"><div class="page-title">Tracing</div><div class="live-badge">Live</div></div>
    <div class="page-subtitle">Agent execution traces &middot; OpenTelemetry</div>
  </div>
  <div class="tabs">
    <div class="tab active" id="ht-sess" onclick="switchMainTab('sess')">Conversations</div>
    <div class="tab" id="ht-traces" onclick="switchMainTab('traces')">Traces</div>
    <div class="tab" id="ht-spans" onclick="switchMainTab('spans')">Spans</div>
  </div>
  <div id="loading">Loading&hellip;</div>
  <div class="tab-content active" id="tab-sess"><div id="sess-stats" class="stats-grid" style="display:none"></div><div id="sess-tbl"></div></div>
  <div class="tab-content" id="tab-traces"><div class="breadcrumb" id="bc-traces"></div><div id="traces-tbl"></div></div>
  <div class="tab-content" id="tab-spans"><div class="breadcrumb" id="bc-spans"></div><div id="spans-tbl"></div></div>
</div>
<div id="overlay" class="panel-overlay" onclick="closePanel()"></div>
<div id="panel" class="panel"></div>
<script src="/dashboard/assets/app.js"></script>
</body>
</html>`;

// ─── Dashboard JS (external file avoids inline-script CSP in VS Code Simple Browser) ───
const DASHBOARD_JS = `const API='/dashboard/api/traces';
let allT=[],convMap={},selSessId=null,selTraceId=null;
const KIND_COLORS={chain:'#6366f1',agent:'#8b5cf6',llm:'#f59e0b',retriever:'#10b981',tool:'#ec4899',sql:'#06b6d4'};
function gk(a){return(a?.['openinference.span.kind']||'chain').toLowerCase()}
function fmtDur(ms){if(ms<1)return'<1ms';if(ms<1000)return Math.round(ms)+'ms';if(ms<60000)return(ms/1000).toFixed(1)+'s';return Math.floor(ms/60000)+'m '+Math.round((ms%60000)/1000)+'s'}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function tryJson(t){try{return JSON.parse(t)}catch{return null}}
function jsonNode(v){
  if(v===null)return span('json-null','null');
  if(Array.isArray(v)){
    const details=document.createElement('details');details.open=true;
    const summary=document.createElement('summary');summary.textContent='Array('+v.length+')';details.appendChild(summary);
    const list=document.createElement('div');list.className='json-node';
    v.forEach((it,i)=>{const row=document.createElement('div');row.className='json-item';row.appendChild(span('json-key',String(i)));row.appendChild(document.createTextNode(': '));row.appendChild(jsonNode(it));list.appendChild(row)});
    details.appendChild(list);return details;
  }
  if(typeof v==='object'){
    const keys=Object.keys(v||{});
    const details=document.createElement('details');details.open=true;
    const summary=document.createElement('summary');summary.textContent='Object('+keys.length+')';details.appendChild(summary);
    const list=document.createElement('div');list.className='json-node';
    keys.forEach(k=>{const row=document.createElement('div');row.className='json-item';row.appendChild(span('json-key',k));row.appendChild(document.createTextNode(': '));row.appendChild(jsonNode(v[k]));list.appendChild(row)});
    details.appendChild(list);return details;
  }
  if(typeof v==='string')return span('json-string','"'+v+'"');
  if(typeof v==='number')return span('json-number',String(v));
  if(typeof v==='boolean')return span('json-bool',String(v));
  return span('json-null','null');
}
function span(cls,text){const s=document.createElement('span');s.className=cls;s.textContent=text;return s}
function applyTheme(theme){
  const normalized=theme==='legacy'?'legacy':'blend';
  document.body.setAttribute('data-theme',normalized);
  const btn=document.getElementById('theme-toggle');
  if(btn){
    if(normalized==='legacy'){btn.textContent='NOW';btn.title='Switch to Current Style'}
    else{btn.textContent='OLD';btn.title='Switch to Pre-merge Style'}
  }
}
function toggleTheme(){
  const current=document.body.getAttribute('data-theme')==='legacy'?'legacy':'blend';
  applyTheme(current==='legacy'?'blend':'legacy');
}
function initTheme(){
  applyTheme('legacy');
}
function setJsonMode(id,mode){const j=document.getElementById(id+'-json'),r=document.getElementById(id+'-raw');if(!j||!r)return;j.style.display=mode==='json'?'block':'none';r.style.display=mode==='raw'?'block':'none';}
function bindIoButtons(){document.querySelectorAll('.io-toggle[data-io]').forEach(btn=>{btn.addEventListener('click',()=>{const io=btn.getAttribute('data-io'),mode=btn.getAttribute('data-mode');if(!io||!mode)return;setJsonMode(io,mode)})})}
function renderJsonBlock(id,text){const j=document.getElementById(id+'-json'),btn=document.getElementById(id+'-btn-json');if(!j||!btn)return;const parsed=tryJson(text);if(parsed===null){btn.disabled=true;j.style.display='none';return;}j.innerHTML='';j.appendChild(jsonNode(parsed));}
function nodeLabel(s){const op=s.operationName,a=s.attributes||{};if(op==='agent.run')return a['agent.id']||op;if(op==='llm.call')return a['llm.model_name']||'LLM';if(op.startsWith('tool.'))return op.slice(5);if(op.startsWith('retrieval.'))return op.slice(10);if(op.startsWith('agent.'))return op.slice(6);return op}
async function load(){
  document.getElementById('loading').style.display='block';
  ['sess-tbl','traces-tbl','spans-tbl'].forEach(id=>{const e=document.getElementById(id);if(e)e.innerHTML=''});
  try{
    const r=await fetch(API+'?lookback='+document.getElementById('lb').value+'&limit='+document.getElementById('lm').value);
    if(!r.ok)throw new Error('Server '+r.status);
    const d=await r.json();if(d.error)throw new Error(d.error);
    allT=d.traces||[];groupSessions();
    document.getElementById('loading').style.display='none';
    renderSessions();
  }catch(e){document.getElementById('loading').innerHTML='<span style="color:var(--red)">'+esc(e.message)+'</span>'}
}
function groupSessions(){
  convMap={};
  allT.forEach((t,i)=>{const sid=t.conversationSlug||t.conversationId||('anon-'+i);if(!convMap[sid])convMap[sid]={id:sid,slug:t.conversationSlug,traces:[],tokens:0,firstTime:t.startTime,lastTime:t.startTime,firstMsg:'',lastMsg:''};const g=convMap[sid];g.traces.push(t);g.tokens+=t.tokens?.total||0;if(t.startTime<g.firstTime){g.firstTime=t.startTime;g.firstMsg=t.inputValue||''}if(t.startTime>g.lastTime){g.lastTime=t.startTime;g.lastMsg=t.inputValue||''}});
  Object.values(convMap).forEach(g=>{if(!g.firstMsg&&g.traces.length)g.firstMsg=g.traces[0].inputValue||''});
}
function renderSessions(){
  const ss=Object.values(convMap).sort((a,b)=>b.lastTime>a.lastTime?1:-1);
  const st=document.getElementById('sess-stats');
  if(ss.length){st.style.display='grid';const totT=allT.length,totS=allT.reduce((s,t)=>s+t.spanCount,0),totTk=allT.reduce((s,t)=>s+(t.tokens?.total||0),0),errs=allT.filter(t=>t.status==='error').length;st.innerHTML='<div class="stat-card"><div class="stat-value">'+ss.length+'</div><div class="stat-label">Conversations</div></div><div class="stat-card"><div class="stat-value">'+totT+'</div><div class="stat-label">Traces</div></div><div class="stat-card"><div class="stat-value">'+totS.toLocaleString()+'</div><div class="stat-label">Spans</div></div><div class="stat-card"><div class="stat-value">'+totTk.toLocaleString()+'</div><div class="stat-label">Tokens</div></div><div class="stat-card"><div class="stat-value">'+errs+'</div><div class="stat-label">Errors</div></div>'}else st.style.display='none';
  const c=document.getElementById('sess-tbl');
  if(!ss.length){c.innerHTML='<div class="empty-state"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><div>No traces yet. Send a chat message to see traces appear here.</div></div>';return}
  let h='<table class="data-table"><thead><tr><th>Project / Conversation</th><th>Traces</th><th>Tokens</th><th>Duration</th><th>First Message</th><th>Last Active</th></tr></thead><tbody>';
  ss.forEach(s=>{const dur=s.traces.length>1?fmtDur(new Date(s.lastTime)-new Date(s.firstTime)):'--';h+='<tr onclick="pickSession(&quot;'+s.id+'&quot;)">';h+='<td><strong style="color:var(--text)">'+(s.slug||s.id.slice(0,12))+'</strong></td>';h+='<td class="mono">'+s.traces.length+'</td>';h+='<td class="mono">'+s.tokens.toLocaleString()+'</td>';h+='<td class="mono">'+dur+'</td>';h+='<td style="max-width:240px;color:var(--text-secondary)">'+esc((s.firstMsg||'--').slice(0,60))+'</td>';h+='<td class="mono">'+new Date(s.lastTime).toLocaleString()+'</td></tr>'});
  c.innerHTML=h+'</tbody></table>';
}
function pickSession(sid){selSessId=sid;switchMainTab('traces');renderTraces()}
function renderTraces(){
  const sess=convMap[selSessId];
  document.getElementById('bc-traces').innerHTML=sess?'<a onclick="switchMainTab(&quot;sess&quot;)">Conversations</a><span class="sep">&#8250;</span><strong style="color:var(--text)">'+(sess.slug||selSessId?.slice(0,12))+'</strong><span class="sep">&middot;</span><span>'+sess.traces.length+' traces</span>':'';
  const c=document.getElementById('traces-tbl');if(!sess){c.innerHTML='<div class="empty-state">Select a conversation.</div>';return}
  const traces=[...sess.traces].sort((a,b)=>a.startTime>b.startTime?1:-1);
  let h='<table class="data-table"><thead><tr><th>#</th><th>Time</th><th>Input</th><th>Model</th><th>Spans</th><th>Duration</th><th>Tokens</th><th>Tools</th><th>Status</th></tr></thead><tbody>';
  traces.forEach((t,i)=>{const tools=(t.toolCalls||[]).map(n=>'<span class="badge badge-tool">'+n+'</span>').join('')||'--';const b=t.status==='error'?'<span class="badge badge-err">Error</span>':'<span class="badge badge-ok">OK</span>';h+='<tr onclick="pickTrace(&quot;'+t.traceId+'&quot;)">';h+='<td class="mono">'+(i+1)+'</td><td class="mono">'+new Date(t.startTime).toLocaleTimeString()+'</td><td style="max-width:200px;color:var(--text-secondary)">'+esc((t.inputValue||'--').slice(0,50))+'</td><td class="mono" style="color:var(--amber)">'+(t.model||'--')+'</td><td class="mono">'+t.spanCount+'</td><td class="mono">'+fmtDur(t.durationMs)+'</td><td class="mono">'+(t.tokens?.total||0)+'</td><td>'+tools+'</td><td>'+b+'</td></tr>'});
  c.innerHTML=h+'</tbody></table>';
}
async function pickTrace(tid){
  selTraceId=tid;switchMainTab('spans');
  const c=document.getElementById('spans-tbl');c.innerHTML='<div class="empty-state">Loading spans&hellip;</div>';
  const sess=convMap[selSessId],trace=allT.find(t=>t.traceId===tid);
  document.getElementById('bc-spans').innerHTML='<a onclick="switchMainTab(&quot;sess&quot;)">Conversations</a><span class="sep">&#8250;</span><a onclick="switchMainTab(&quot;traces&quot;)">'+(sess?.slug||selSessId?.slice(0,10)||'--')+'</a><span class="sep">&#8250;</span><strong style="color:var(--text)">'+(trace?.inputValue?.slice(0,30)||tid.slice(0,8))+'</strong>';
  try{const r=await fetch(API+'/'+tid);const d=await r.json();renderSpanTable(d)}catch{c.innerHTML='<div class="empty-state" style="color:var(--red)">Failed to load spans</div>'}
}
function renderSpanTable(d){
  const sp=d.spans||[],c=document.getElementById('spans-tbl');if(!sp.length){c.innerHTML='<div class="empty-state">No spans.</div>';return}
  let h='<table class="data-table"><thead><tr><th>#</th><th>Operation</th><th>Kind</th><th>Duration</th><th>Status</th></tr></thead><tbody>';
  sp.forEach((s,i)=>{const k=gk(s.attributes),color=KIND_COLORS[k]||'#6366f1';const b=s.status==='error'?'<span class="badge badge-err">Error</span>':'<span class="badge badge-ok">OK</span>';h+='<tr onclick="openPanel(&quot;'+d.traceId+'&quot;)">';h+='<td class="mono">'+(i+1)+'</td><td><span style="display:inline-flex;align-items:center;gap:6px"><span class="wf-dot" style="background:'+color+'"></span><strong>'+esc(s.operationName)+'</strong></span></td><td class="mono" style="color:'+color+'">'+k+'</td><td class="mono">'+fmtDur(s.durationMs)+'</td><td>'+b+'</td></tr>'});
  c.innerHTML=h+'</tbody></table>';window._panelData=d;
}
function switchMainTab(t){document.querySelectorAll('.tab').forEach(e=>e.classList.remove('active'));document.getElementById('ht-'+t).classList.add('active');document.querySelectorAll('.tab-content').forEach(e=>e.classList.remove('active'));document.getElementById('tab-'+t).classList.add('active')}
async function openPanel(tid){
  const p=document.getElementById('panel'),o=document.getElementById('overlay');
  p.innerHTML='<div style="padding:48px;text-align:center;color:var(--text-muted)">Loading&hellip;</div>';
  p.classList.add('open');o.classList.add('open');
  try{let d=window._panelData;if(!d||d.traceId!==tid){const r=await fetch(API+'/'+tid);d=await r.json()}renderPanel(d)}catch{p.innerHTML='<div style="padding:48px;color:var(--red)">Failed</div>'}
}
function closePanel(){document.getElementById('panel').classList.remove('open');document.getElementById('overlay').classList.remove('open')}
function switchPanelTab(t){document.querySelectorAll('.panel-tab').forEach(e=>e.classList.remove('active'));document.getElementById('pt-'+t).classList.add('active');document.querySelectorAll('.panel-tab-content').forEach(e=>e.classList.remove('active'));document.getElementById('ptc-'+t).classList.add('active')}
function buildTree(spans){
  const map={};spans.forEach((s,i)=>{map[s.spanId]={span:s,idx:i,children:[]}});
  const roots=[];
  spans.forEach(s=>{if(s.parentSpanId&&map[s.parentSpanId])map[s.parentSpanId].children.push(map[s.spanId]);else roots.push(map[s.spanId])});
  return{roots,map};
}
function renderPanel(d){
  const p=document.getElementById('panel'),sp=d.spans||[];
  const root=sp.find(s=>!s.parentSpanId)||sp[0];
  const agentName=(root?.attributes?.['agent.id'])||d.rootOperation||'Trace';
  const minUs=Math.min(...sp.map(s=>s.startTimeUs)),maxUs=Math.max(...sp.map(s=>s.startTimeUs+s.durationMs*1000));
  const totalMs=Math.max((maxUs-minUs)/1000,1);
  let h='<div class="panel-header"><div class="panel-header-row"><h2>'+esc(agentName)+'</h2><button class="panel-close" onclick="closePanel()">&#x2715;</button></div><div class="panel-meta"><span class="mono">'+d.traceId.slice(0,16)+'&hellip;</span><span>'+d.spanCount+' spans</span><span>'+fmtDur(totalMs)+'</span></div></div>';
  h+='<div class="panel-body">';
  h+='<div class="panel-tabs"><div class="panel-tab active" id="pt-timeline" onclick="switchPanelTab(&quot;timeline&quot;)">Timeline</div><div class="panel-tab" id="pt-graph" onclick="switchPanelTab(&quot;graph&quot;)">Execution Graph</div></div>';
  h+='<div class="panel-tab-content active" id="ptc-timeline"><div class="waterfall">';
  const ticks=6;h+='<div class="wf-ruler">';for(let i=0;i<=ticks;i++)h+='<span class="wf-tick">'+fmtDur(totalMs*i/ticks)+'</span>';h+='</div>';
  sp.forEach((s,i)=>{const k=gk(s.attributes),color=KIND_COLORS[k]||'#6366f1',oP=(s.startTimeUs-minUs)/1000/totalMs*100,wP=s.durationMs/totalMs*100;
    h+='<div class="wf-row" onclick="selectSpan('+i+')" id="wfr'+i+'"><div class="wf-label"><span class="wf-dot" style="background:'+color+'"></span><span class="wf-name">'+esc(nodeLabel(s))+'</span></div><div class="wf-track"><div class="wf-bar" style="left:'+oP+'%;width:'+Math.max(wP,.5)+'%;background:'+color+'">'+(wP>10?'<span class="wf-bar-label">'+fmtDur(s.durationMs)+'</span>':'')+'</div></div><div class="wf-dur">'+fmtDur(s.durationMs)+'</div></div>'});
  h+='</div><div id="spanDetail" style="margin-top:16px;border-top:1px solid var(--border);padding-top:16px"><div style="color:var(--text-muted);font-size:12px">Click a span above to see details.</div></div></div>';
  h+='<div class="panel-tab-content" id="ptc-graph">'+renderGraph(sp)+'</div>';
  h+='</div>';
  p.innerHTML=h;window._sp=sp;if(sp.length)selectSpan(0);
}
function selectSpan(i){
  const sp=window._sp||[],s=sp[i];if(!s)return;
  document.querySelectorAll('.wf-row').forEach((r,j)=>r.classList.toggle('selected',j===i));
  document.querySelectorAll('.gnode').forEach(n=>n.classList.remove('selected'));
  const gn=document.getElementById('gn'+i);if(gn)gn.classList.add('selected');
  const a=s.attributes||{},inp=a['input.value']||'',out=a['output.value']||'',k=gk(a),color=KIND_COLORS[k]||'#6366f1';
  let h='<div class="detail-section"><div style="display:flex;align-items:center;gap:8px;margin-bottom:12px"><span class="wf-dot" style="width:10px;height:10px;background:'+color+'"></span><span style="font-size:15px;font-weight:700">'+esc(s.operationName)+'</span></div>';
  h+='<table class="detail-table"><tbody>';
  h+='<tr><td>Kind</td><td style="color:'+color+'">'+(a['openinference.span.kind']||k)+'</td></tr>';
  h+='<tr><td>Duration</td><td>'+fmtDur(s.durationMs)+'</td></tr>';
  h+='<tr><td>Status</td><td>'+(s.status==='error'?'<span style="color:var(--red)">Error</span>':'<span style="color:var(--green)">OK</span>')+'</td></tr>';
  h+='</tbody></table></div>';
  if(inp){const iid='io-in-'+i;h+='<div class="io-row"><div class="io-label input">Input</div><div class="io-actions"><button id="'+iid+'-btn-json" class="io-toggle" data-io="'+iid+'" data-mode="json">JSON</button><button class="io-toggle" data-io="'+iid+'" data-mode="raw">Raw</button></div></div><div id="'+iid+'-json" class="json-tree" style="display:none"></div><div id="'+iid+'-raw" class="code-block">'+esc(inp)+'</div>'}
  if(out){const oid='io-out-'+i;h+='<div class="io-row"><div class="io-label output">Output</div><div class="io-actions"><button id="'+oid+'-btn-json" class="io-toggle" data-io="'+oid+'" data-mode="json">JSON</button><button class="io-toggle" data-io="'+oid+'" data-mode="raw">Raw</button></div></div><div id="'+oid+'-json" class="json-tree" style="display:none"></div><div id="'+oid+'-raw" class="code-block">'+esc(out)+'</div>'}
  const fl=Object.entries(a).filter(([k])=>!['input.value','output.value','openinference.span.kind'].includes(k));
  if(fl.length){h+='<div class="detail-section"><div class="detail-title">Attributes</div><table class="detail-table"><tbody>';fl.forEach(([k,v])=>h+='<tr><td>'+esc(k)+'</td><td>'+esc(String(v))+'</td></tr>');h+='</tbody></table></div>'}
  if(s.events?.length){h+='<div class="detail-section"><div class="detail-title">Events</div><table class="detail-table"><tbody>';s.events.forEach(e=>h+='<tr><td>'+esc(e.name)+'</td><td class="mono">'+new Date(e.timestamp).toLocaleTimeString()+'</td></tr>');h+='</tbody></table></div>'}
  document.getElementById('spanDetail').innerHTML=h;
  bindIoButtons();
  if(inp){renderJsonBlock('io-in-'+i,inp)}
  if(out){renderJsonBlock('io-out-'+i,out)}
}
function renderGraph(spans){
  const{roots}=buildTree(spans);
  const nw=140,nh=48,gx=16,gy=56,px=20,py=20,maxCols=4;
  const positions={};
  function layoutNode(node,cx,cy){
    positions[node.span.spanId]={x:cx,y:cy,idx:node.idx};
    const kids=node.children;if(!kids.length)return{w:nw,h:nh};
    const rows=[];for(let i=0;i<kids.length;i+=maxCols)rows.push(kids.slice(i,i+maxCols));
    let ry=cy+nh+gy,maxW=nw,totalH=nh;
    rows.forEach(row=>{const rowW=row.length*(nw+gx)-gx;const rowStartX=cx+nw/2-rowW/2;let rowMaxH=nh;row.forEach((child,ci)=>{const childX=rowStartX+ci*(nw+gx);const result=layoutNode(child,childX,ry);if(result.h>rowMaxH)rowMaxH=result.h});maxW=Math.max(maxW,rowW);ry+=rowMaxH+gy;totalH+=rowMaxH+gy});
    return{w:maxW,h:totalH};
  }
  let rootX=px;roots.forEach(r=>{const result=layoutNode(r,rootX,py);rootX+=result.w+gx*3});
  let svgW=0,svgH=0;Object.values(positions).forEach(p=>{if(p.x+nw+px>svgW)svgW=p.x+nw+px;if(p.y+nh+py>svgH)svgH=p.y+nh+py});
  svgW=Math.max(svgW,300);svgH=Math.max(svgH,120);
  let svg='<div class="graph-container"><svg width="'+svgW+'" height="'+svgH+'" viewBox="0 0 '+svgW+' '+svgH+'">';
  svg+='<defs><marker id="arr" markerWidth="7" markerHeight="5" refX="7" refY="2.5" orient="auto"><polygon points="0 0, 7 2.5, 0 5" fill="#aaaaaa"/></marker></defs>';
  function drawEdges(node){const pp=positions[node.span.spanId];if(!pp)return;node.children.forEach(child=>{const cp=positions[child.span.spanId];if(!cp)return;const x1=pp.x+nw/2,y1=pp.y+nh,x2=cp.x+nw/2,y2=cp.y;const midY=(y1+y2)/2;svg+='<path class="gedge" d="M'+x1+' '+y1+' C'+x1+' '+midY+' '+x2+' '+midY+' '+x2+' '+y2+'" stroke="#aaaaaa" marker-end="url(#arr)"/>';drawEdges(child)})}
  roots.forEach(drawEdges);
  spans.forEach((s,i)=>{const pos=positions[s.spanId];if(!pos)return;const k=gk(s.attributes),color=KIND_COLORS[k]||'#6366f1';const label=nodeLabel(s).slice(0,15);const isErr=s.status==='error';svg+='<g class="gnode" id="gn'+i+'" onclick="selectSpan('+i+')">';svg+='<rect x="'+pos.x+'" y="'+pos.y+'" width="'+nw+'" height="'+nh+'" rx="8" ry="8" fill="'+color+'14" stroke="'+color+'"'+(isErr?' stroke-dasharray="4"':'')+'/>';svg+='<text x="'+(pos.x+nw/2)+'" y="'+(pos.y+20)+'" text-anchor="middle" style="font-size:11px;font-weight:600;fill:var(--text)">'+esc(label)+'</text>';svg+='<text class="gdur" x="'+(pos.x+nw/2)+'" y="'+(pos.y+36)+'" text-anchor="middle" style="font-size:9px;fill:var(--text-muted)">'+fmtDur(s.durationMs)+'</text>';if(isErr)svg+='<circle cx="'+(pos.x+nw-8)+'" cy="'+(pos.y+8)+'" r="3" fill="var(--red)"/>';svg+='</g>'});
  svg+='</svg></div>';return svg;
}
function showLoadError(msg){const el=document.getElementById('loading');if(!el)return;el.innerHTML='<span style="color:var(--red)">'+esc(msg)+'</span>'}
window.addEventListener('error',e=>showLoadError(e.message||'Dashboard error'));
window.addEventListener('unhandledrejection',e=>showLoadError(e.reason?.message||'Unhandled error'));
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePanel()});
initTheme();
try{load()}catch(e){showLoadError(e.message||'Failed to load')}
`;

// ─── Routes ───────────────────────────────────────────────────────────────────

type DashboardUseCases = {
  listTraces: ListTracesUseCase;
  getTrace: GetTraceUseCase;
};

type DashboardProjectRow = {
  id: string;
  name: string;
  bookmarked: boolean;
  created_at: Date;
  updated_at: Date;
};

type DashboardProjectStatsRow = {
  project_id: string;
  trace_count: string | number;
  last_active: Date | null;
};

type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

const DASHBOARD_CACHE_TTL_MS = Math.max(
  0,
  Number(process.env['DASHBOARD_CACHE_TTL_MS'] ?? '60000'),
);

const listCache = new Map<string, CacheEntry<{ traces: DashboardTraceListItem[] }>>();
const projectCache = new Map<string, CacheEntry<{ projects: DashboardProjectItem[] }>>();
const detailCache = new Map<string, CacheEntry<DashboardTraceDetail>>();
type MemoryProject = {
  id: string;
  name: string;
  description: string;
  bookmarked: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const ensuredProjectTables = new WeakSet<postgres.Sql>();
const memoryProjectsByApiKey = new Map<string, Map<string, MemoryProject>>();

function getFromCache<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  if (DASHBOARD_CACHE_TTL_MS === 0) return null;

  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return null;
  }

  return entry.value;
}

function setCache<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (DASHBOARD_CACHE_TTL_MS === 0) return;

  cache.set(key, {
    value,
    expiresAt: Date.now() + DASHBOARD_CACHE_TTL_MS,
  });
}

// Thrown when a project-creating request can't figure out which
// organization to create the project under (e.g. an org-less user with no
// explicit orgId, or a brand-new API key with no prior projects to infer
// one from) — a 400, distinct from ForbiddenError's 403, since there's no
// org to be forbidden from yet.
class OrganizationResolutionError extends Error {}

function dashboardErrorResponse(
  c: Context<{ Variables: AuthVariables }>,
  err: unknown,
) {
  if (err instanceof ProjectAccessDeniedError) {
    return c.json({ error: "Forbidden" }, 403);
  }
  if (err instanceof ForbiddenError) {
    return c.json({ error: err.message }, 403);
  }
  if (err instanceof OrganizationResolutionError) {
    return c.json({ error: err.message }, 400);
  }
  if (err instanceof DatabaseConnectivityError || isTransientDbError(err)) {
    return c.json(
      {
        error:
          err instanceof Error && err.message
            ? err.message
            : "Database temporarily unavailable. Please retry.",
        retryable: true,
      },
      503,
    );
  }
  return c.json({ error: err instanceof Error ? err.message : "Internal error" }, 500);
}

export async function ensureEvalProjectsTable(sql: postgres.Sql): Promise<void> {
  if (ensuredProjectTables.has(sql)) return;
  await sql`
    CREATE TABLE IF NOT EXISTS eval_projects (
      api_key      TEXT        NOT NULL,
      id           TEXT        NOT NULL,
      name         TEXT        NOT NULL,
      description  TEXT        NOT NULL DEFAULT '',
      bookmarked   BOOLEAN     NOT NULL DEFAULT FALSE,
      created_at   TIMESTAMPTZ NOT NULL,
      updated_at   TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (api_key, id)
    )
  `;
  await sql`ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS bookmarked BOOLEAN NOT NULL DEFAULT FALSE`;
  // Defensive only — the real migration (20260810_organizations.sql) adds
  // this as NOT NULL with a FK once backfilled. This lazy fallback only
  // fires if eval_projects didn't exist yet at all (schema.sql not applied
  // first), so it can't assume organizations exists to backfill against.
  await sql`ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS org_id UUID`;
  await sql`ALTER TABLE eval_projects ADD COLUMN IF NOT EXISTS created_by_user_id UUID`;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_eval_projects_api_key_updated_at
    ON eval_projects (api_key, updated_at DESC)
  `;
  ensuredProjectTables.add(sql);
}

async function resolveOrgIdForNewProject(params: {
  sql: postgres.Sql;
  authService: AuthService;
  identity: AuthenticatedIdentity;
  apiKey: string;
  requestedOrgId?: string;
}): Promise<string> {
  const { sql, authService, identity, apiKey, requestedOrgId } = params;

  if (requestedOrgId) {
    await authService.requireOrgRole(identity, requestedOrgId, "admin");
    return requestedOrgId;
  }

  if (identity.apiKeyOrgId) {
    return identity.apiKeyOrgId;
  }

  if (identity.userId) {
    const orgs = await authService.listMyOrganizations(identity);
    const adminOrgs = orgs.filter((org) => org.role === "admin");
    if (adminOrgs.length === 1) return adminOrgs[0]!.id;
    if (adminOrgs.length === 0) {
      throw new OrganizationResolutionError(
        "You don't have admin rights on any organization yet — create one first.",
      );
    }
    throw new OrganizationResolutionError(
      "orgId is required — you belong to multiple organizations.",
    );
  }

  if (identity.isSiteAdmin) {
    // Operator API key with no explicit orgId: infer it from this key's own
    // prior projects, so legacy keys (e.g. the default "local-dev") keep
    // working with zero payload changes after the org backfill.
    const rows = await sql<{ org_id: string | null }[]>`
      SELECT org_id FROM eval_projects
      WHERE api_key = ${apiKey} AND org_id IS NOT NULL
      ORDER BY created_at ASC LIMIT 1
    `;
    const orgId = rows[0]?.org_id;
    if (!orgId) {
      throw new OrganizationResolutionError(
        "orgId is required for the first project created with this API key.",
      );
    }
    return orgId;
  }

  throw new ForbiddenError("This API key cannot create new projects.");
}

async function withProjectListMetadata(
  sql: postgres.Sql,
  projects: DashboardProjectItem[],
): Promise<DashboardProjectItem[]> {
  const metadata = await loadProjectListMetadata(
    sql,
    projects.map((project) => project.projectId),
  );

  return projects.map((project) => {
    const projectMetadata = metadata.get(project.projectId);
    return projectMetadata ? { ...project, ...projectMetadata } : project;
  });
}

function mergeProjectsFromClickHouseStats(
  storedProjects: DashboardProjectRow[],
  stats: Array<{ projectId: string; traceCount: number; lastActive: string | null }>,
): DashboardProjectItem[] {
  const storedById = new Map(
    storedProjects.map((project) => [project.id, project]),
  );
  const mergedById = new Map<string, DashboardProjectItem>();

  for (const stat of stats) {
    const stored = storedById.get(stat.projectId);
    mergedById.set(stat.projectId, {
      projectId: stat.projectId,
      name: stored?.name?.trim() || formatProjectName(stat.projectId),
      traceCount: stat.traceCount,
      experimentCount: 0,
      owner: null,
      lastActive: stat.lastActive,
      bookmarked: stored?.bookmarked ?? false,
    });
  }

  for (const project of storedProjects) {
    if (mergedById.has(project.id)) continue;
    mergedById.set(project.id, {
      projectId: project.id,
      name: project.name?.trim() || formatProjectName(project.id),
      traceCount: 0,
      experimentCount: 0,
      owner: null,
      lastActive: null,
      bookmarked: project.bookmarked,
    });
  }

  return Array.from(mergedById.values()).sort((a, b) => {
    const aMs = a.lastActive ? Date.parse(a.lastActive) : 0;
    const bMs = b.lastActive ? Date.parse(b.lastActive) : 0;
    if (aMs !== bMs) return bMs - aMs;
    if (a.bookmarked !== b.bookmarked) return a.bookmarked ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function mergeProjectsFromMemory(
  storedProjects: MemoryProject[],
  projectItems: DashboardProjectItem[],
): DashboardProjectItem[] {
  const storedById = new Map(
    storedProjects.map((project) => [project.id, project]),
  );
  const mergedById = new Map<string, DashboardProjectItem>();

  for (const item of projectItems) {
    const stored = storedById.get(item.projectId);
    mergedById.set(item.projectId, {
      ...item,
      name: stored?.name?.trim() || item.name,
      bookmarked: stored?.bookmarked ?? item.bookmarked,
    });
  }

  for (const project of storedProjects) {
    if (mergedById.has(project.id)) continue;
    mergedById.set(project.id, {
      projectId: project.id,
      name: project.name?.trim() || formatProjectName(project.id),
      traceCount: 0,
      experimentCount: 0,
      owner: null,
      lastActive: null,
      bookmarked: project.bookmarked,
    });
  }

  return Array.from(mergedById.values()).sort((a, b) => {
    const aMs = a.lastActive ? Date.parse(a.lastActive) : 0;
    const bMs = b.lastActive ? Date.parse(b.lastActive) : 0;
    if (aMs !== bMs) return bMs - aMs;
    if (a.bookmarked !== b.bookmarked) return a.bookmarked ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function mergeProjectsFromRows(
  storedProjects: DashboardProjectRow[],
  traceStats: DashboardProjectStatsRow[],
): DashboardProjectItem[] {
  const statsByProject = new Map<
    string,
    { traceCount: number; lastActive: string | null }
  >();
  for (const stat of traceStats) {
    const projectId = stat.project_id?.trim() || "unknown";
    statsByProject.set(projectId, {
      traceCount: Number(stat.trace_count ?? 0),
      lastActive: stat.last_active ? stat.last_active.toISOString() : null,
    });
  }

  return storedProjects
    .map((project) => {
      const stats = statsByProject.get(project.id);
      return {
        projectId: project.id,
        name: project.name?.trim() || formatProjectName(project.id),
        traceCount: stats?.traceCount ?? 0,
        experimentCount: 0,
        owner: null,
        lastActive: stats?.lastActive ?? null,
        bookmarked: project.bookmarked,
      };
    })
    .sort((a, b) => {
      const aMs = a.lastActive ? Date.parse(a.lastActive) : 0;
      const bMs = b.lastActive ? Date.parse(b.lastActive) : 0;
      if (aMs !== bMs) return bMs - aMs;
      if (a.bookmarked !== b.bookmarked) return a.bookmarked ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

function getMemoryProjects(apiKey: string): Map<string, MemoryProject> {
  let projects = memoryProjectsByApiKey.get(apiKey);
  if (!projects) {
    projects = new Map();
    memoryProjectsByApiKey.set(apiKey, projects);
  }
  return projects;
}

export function createDashboardRoutes(
  useCases: DashboardUseCases,
  sql: postgres.Sql | undefined,
  authService: AuthService,
) {
  const app = new Hono<{ Variables: AuthVariables }>();

  // ─── Serve dashboard UI ────────────────────────────────────────────────────
  app.get("/", (c) => c.html(DASHBOARD_HTML));

  // ─── Serve dashboard JS (external file — avoids VS Code webview CSP issue) ─
  app.get("/assets/app.js", (c) => {
    c.header("Content-Type", "application/javascript; charset=utf-8");
    c.header("Cache-Control", "no-cache");
    return c.body(DASHBOARD_JS);
  });

  subscribeDashboardEvents({
    listener: (event) => {
      if (event.type !== "trace.completed") return;
      for (const key of listCache.keys()) {
        if (key.endsWith(`::${event.projectId}`) || key.includes(`::${event.projectId}::`)) {
          listCache.delete(key);
        }
      }
      for (const key of detailCache.keys()) {
        if (key.includes(event.traceId)) {
          detailCache.delete(key);
        }
      }
    },
  });

  app.get("/api/metrics", (c) => {
    return c.json({ metrics: MetricRegistry.list() });
  });

  app.get("/api/metrics/:metricId", (c) => {
    const metricId = c.req.param("metricId");
    const metric = MetricRegistry.get(metricId);
    if (!metric) {
      return c.json({ error: `Metric not found: ${metricId}` }, 404);
    }
    return c.json({ metric });
  });

  app.get("/api/events", async (c) => {
    const projectId = (c.req.query("projectId") ?? "").trim() || undefined;
    const identity = c.get("identity") as AuthenticatedIdentity;
    try {
      if (projectId) {
        await authService.requireProjectRole(identity, projectId, "viewer");
      }
    } catch (error) {
      return dashboardErrorResponse(c, error);
    }

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "connected",
        data: JSON.stringify({ projectId: projectId ?? null }),
      });

      const unsubscribe = subscribeDashboardEvents({
        projectId,
        listener: (event) => {
          void stream.writeSSE({
            event: event.type,
            data: JSON.stringify(event),
          });
        },
      });

      const heartbeatMs = Number(process.env["SSE_HEARTBEAT_MS"] ?? "15000");
      const interval = setInterval(() => {
        void stream.writeSSE({
          event: "heartbeat",
          data: JSON.stringify({ at: new Date().toISOString() }),
        });
      }, heartbeatMs);

      stream.onAbort(() => {
        clearInterval(interval);
        unsubscribe();
      });

      while (true) {
        await stream.sleep(60_000);
      }
    });
  });

  // In-flight deduplication: if two requests arrive for the same cache key before
  // the DB query completes, the second one waits for the first promise instead of
  // firing a second concurrent query (which the cloud DB sometimes rejects).
  const inFlightList = new Map<string, Promise<{ traces: DashboardTraceListItem[] }>>();

  // ─── List traces ────────────────────────────────────────────────────────
  app.get('/api/traces', async (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? '50'), 10_000);
    const offset = Math.max(Number(c.req.query('offset') ?? '0'), 0);
    const lookback = c.req.query('lookback') ?? '14d';
    const projectId = (c.req.query('projectId') ?? '').trim() || undefined;
    const lookbackMs = parseLookback(lookback);
    // A pure session-cookie caller has no apiKey set — falls back to the
    // configured dashboard key, same as the other /api/* routes in this
    // file. Without this, postgres.js throws UNDEFINED_VALUE, which is an
    // *uncaught* rejection deep in withDbRetry/the trace repository and
    // crashes the whole process, not just this one request.
    const apiKey = c.get('apiKey') ?? '';
    const identity = c.get('identity') as AuthenticatedIdentity;
    try {
      if (projectId) {
        await authService.requireProjectRole(identity, projectId, 'viewer');
      }
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }
    // No explicit projectId means "list everything I can see" — resolve
    // that from the caller's identity rather than returning every project
    // sharing this api_key. null means unrestricted (site admin / legacy
    // unrestricted key).
    const accessibleProjectIds = projectId
      ? null
      : await authService.listAccessibleProjectIds(identity);
    const listCacheKey = `${apiKey}::${lookback}::${limit}::${offset}::${projectId ?? 'all-projects'}::${
      accessibleProjectIds ? [...accessibleProjectIds].sort().join(',') : 'unrestricted'
    }`;

    const cached = getFromCache(listCache, listCacheKey);
    if (cached) {
      return c.json(cached);
    }

    // Deduplicate: reuse an existing in-flight promise for the same key.
    let pending = inFlightList.get(listCacheKey);
    if (!pending) {
      pending = (async () => {
        const traces = await useCases.listTraces.execute({
          apiKey,
          filter:
            lookbackMs == null
              ? {
                  limit,
                  offset,
                  projectId,
                  projectIds: accessibleProjectIds ?? undefined,
                  since: new Date(0),
                  projectScoped: true,
                }
              : {
                  limit,
                  offset,
                  since: new Date(Date.now() - lookbackMs),
                  projectId,
                  projectIds: accessibleProjectIds ?? undefined,
                  projectScoped: true,
                },
        });
        const items = traces.map(toListItem);
        const payload = { traces: items };
        setCache(listCache, listCacheKey, payload);
        return payload;
      })();

      inFlightList.set(listCacheKey, pending);
      // Clean up the in-flight entry when done (success or error).
      pending.finally(() => inFlightList.delete(listCacheKey));
    }

    try {
      const payload = await pending;
      return c.json(payload);
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }
  });

  // ─── List projects for project selector ───────────────────────────────────
  app.get('/api/projects', async (c) => {
    const limit = Math.min(Number(c.req.query('limit') ?? '2000'), 5000);
    const lookback = c.req.query('lookback') ?? 'all';
    const lookbackMs = parseLookback(lookback);
    // Same session-cookie-only fallback as the write routes below — a pure
    // cookie caller (no Authorization/x-api-key header) has apiKey
    // undefined here, which postgres.js rejects outright as a query
    // parameter ("UNDEFINED_VALUE: Undefined values are not allowed").
    const apiKey = c.get('apiKey') ?? '';
    const orgId = c.req.query('orgId')?.trim() || undefined;
    // api_key alone is not a tenant boundary — many unrelated orgs' projects
    // share the legacy DASHBOARD_API_KEY ("local-dev"), which is what every
    // session-cookie (browser) caller resolves to above. The caller's real
    // identity (session or scoped API key) is what actually determines which
    // projects they may see. null means unrestricted (site admin, or a
    // fully unrestricted legacy key) — falls through to the old "everything
    // under this api_key" behavior, unchanged for that case.
    const identity = c.get('identity') as AuthenticatedIdentity;
    const accessibleProjectIds = await authService.listAccessibleProjectIds(identity);
    const unrestricted = accessibleProjectIds === null;
    const cacheKey = `${apiKey}::projects::${lookback}::${limit}::${orgId ?? 'all'}::${
      accessibleProjectIds ? [...accessibleProjectIds].sort().join(',') : 'unrestricted'
    }`;
    const cached = getFromCache(projectCache, cacheKey);
    if (cached) {
      return c.json(cached);
    }

    try {
      const clickhouse = getClickHouseClient();
      if (sql) {
        await ensureEvalProjectsTable(sql);
        const storedProjects = await sql<DashboardProjectRow[]>`
          SELECT id, name, bookmarked, created_at, updated_at
          FROM eval_projects
          WHERE ${accessibleProjectIds ? sql`id = ANY(${accessibleProjectIds})` : unrestricted ? sql`TRUE` : sql`api_key = ${apiKey}`}
          ${orgId ? sql`AND org_id = ${orgId}` : sql``}
          ORDER BY updated_at DESC
          LIMIT ${limit}
        `;

        if (clickhouse && (apiKey || storedProjects.length > 0)) {
          // Unbounded lookbacks used to scan all of trace_summaries. Because the
          // query below is scoped to this caller's stored projects, "all" is
          // safe here and yields the true total trace count per project.
          const statsSince =
            lookbackMs == null ? null : new Date(Date.now() - lookbackMs);
          const chStats = await listProjectStatsFromClickHouse({
            client: clickhouse,
            apiKey,
            since: statsSince,
            limit,
            projectIds: storedProjects.map((project) => project.id),
          });
          const merged = mergeProjectsFromClickHouseStats(storedProjects, chStats);
          // listProjectStatsFromClickHouse is keyed by apiKey only (no org
          // or per-caller awareness), and the merge above emits an entry for
          // every ClickHouse project even ones absent from storedProjects —
          // so without this, another tenant's projects with trace data
          // under the same api_key would leak into a scoped request.
          const payload = {
            projects: await withProjectListMetadata(
              sql,
              accessibleProjectIds || orgId
                ? merged.filter((p) => storedProjects.some((sp) => sp.id === p.projectId))
                : merged,
            ),
          };
          setCache(projectCache, cacheKey, payload);
          return c.json(payload);
        }

        const since = lookbackMs == null ? null : new Date(Date.now() - lookbackMs);
        // A session caller has no api_key of its own, so scope by the projects
        // already authorized above (same as the trace list's projectScoped mode).
        const scopedProjectIds = storedProjects.flatMap((project) =>
          expandProjectIdsForQuery(project.id),
        );
        const traceScope = unrestricted
          ? sql`TRUE`
          : apiKey
            ? sql`api_key = ${apiKey}`
            : scopedProjectIds.length > 0
              ? sql`project_id = ANY(${scopedProjectIds})`
              : sql`FALSE`;
        const traceStats = await sql<DashboardProjectStatsRow[]>`
          SELECT
            project_id,
            COUNT(*)::text AS trace_count,
            MAX(started_at) AS last_active
          FROM traces
          WHERE ${traceScope}
          ${since ? sql`AND started_at >= ${since}` : sql``}
          GROUP BY project_id
          ORDER BY MAX(started_at) DESC
          LIMIT ${limit}
        `;

        const payload = {
          projects: await withProjectListMetadata(
            sql,
            mergeProjectsFromRows(storedProjects, traceStats),
          ),
        };
        setCache(projectCache, cacheKey, payload);
        return c.json(payload);
      }

      if (clickhouse) {
        const statsSince =
          lookbackMs == null
            ? new Date(Date.now() - 30 * 86_400_000)
            : new Date(Date.now() - lookbackMs);
        const chStats = await listProjectStatsFromClickHouse({
          client: clickhouse,
          apiKey,
          since: statsSince,
          limit,
        });
        const memoryProjects = Array.from(getMemoryProjects(apiKey).values());
        const payload = {
          projects: mergeProjectsFromMemory(
            memoryProjects,
            mergeProjectsFromClickHouseStats([], chStats),
          ),
        };
        setCache(projectCache, cacheKey, payload);
        return c.json(payload);
      }

      const traces = await useCases.listTraces.execute({
        apiKey,
        filter:
          lookbackMs == null
            ? { limit }
            : { limit, since: new Date(Date.now() - lookbackMs) },
      });
      const memoryProjects = Array.from(getMemoryProjects(apiKey).values());
      const payload = { projects: mergeProjectsFromMemory(memoryProjects, toProjectItems(traces)) };
      setCache(projectCache, cacheKey, payload);
      return c.json(payload);
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }
  });

  // ─── Delete project from selector list (does not delete traces) ───────────
  app.delete('/api/projects/:projectId', async (c) => {
    try {
      const projectId = normalizeProjectId(c.req.param('projectId') ?? '');
      if (!projectId) {
        return c.json({ error: 'projectId is required' }, 400);
      }
      const apiKey = c.get('apiKey') ?? '';

      if (!sql) {
        const deleted = getMemoryProjects(apiKey).delete(projectId);
        projectCache.clear();
        return c.json({ ok: true, projectId, deleted });
      }

      await ensureEvalProjectsTable(sql);

      const [existing] = await sql<{ org_id: string | null }[]>`
        SELECT org_id FROM eval_projects WHERE api_key = ${apiKey} AND id = ${projectId}
      `;
      if (existing?.org_id) {
        const identity = c.get('identity') as AuthenticatedIdentity;
        await authService.requireOrgRole(identity, existing.org_id, 'admin');
      }

      const deletedRows = await sql`
        DELETE FROM eval_projects
        WHERE api_key = ${apiKey}
          AND id = ${projectId}
      `;
      projectCache.clear();
      return c.json({ ok: true, projectId, deleted: deletedRows.count > 0 });
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }
  });

  // ─── Create/update project in DB ──────────────────────────────────────────
  app.post('/api/projects', async (c) => {
    try {
      const body = await c.req.json().catch(() => ({})) as {
        projectId?: unknown;
        name?: unknown;
        description?: unknown;
        bookmarked?: unknown;
        orgId?: unknown;
      };
      const projectIdInput = typeof body.projectId === 'string' ? body.projectId : '';
      const nameInput = typeof body.name === 'string' ? body.name : '';
      const descriptionInput = typeof body.description === 'string' ? body.description : '';
      const bookmarkedInput = typeof body.bookmarked === 'boolean' ? body.bookmarked : false;

      const projectId = normalizeProjectId(projectIdInput || nameInput);
      if (!projectId) {
        return c.json({ error: 'projectId or name is required' }, 400);
      }

      const now = new Date();
      // A pure session-cookie caller (no Authorization/x-api-key header) has
      // no apiKey of their own — resolved below once we know whether this
      // project already exists.
      const explicitApiKey = c.get('apiKey');
      const name = nameInput.trim() || formatProjectName(projectId);
      const description = descriptionInput.trim();
      const requestedOrgId = typeof body.orgId === 'string' ? body.orgId : undefined;

      if (!sql) {
        const memoryApiKey = explicitApiKey ?? '';
        const memoryProjects = getMemoryProjects(memoryApiKey);
        const existing = memoryProjects.get(projectId);
        const saved: MemoryProject = {
          id: projectId,
          name,
          description,
          bookmarked: existing?.bookmarked ?? bookmarkedInput,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        memoryProjects.set(projectId, saved);
        projectCache.clear();
        return c.json({
          projectId: saved.id,
          name: saved.name,
          bookmarked: saved.bookmarked,
          updatedAt: saved.updatedAt.toISOString(),
        });
      }

      await ensureEvalProjectsTable(sql);

      const identity = c.get('identity') as AuthenticatedIdentity;
      const orgId = await resolveOrgIdForNewProject({
        sql,
        authService,
        identity,
        apiKey: explicitApiKey ?? '',
        requestedOrgId,
      });

      // Reuse this project's own existing key (scoped to the same org, so a
      // same-named project in a different org never inherits someone else's
      // key) if one already exists — repeated create/update calls from the
      // same session should keep updating the same row, not spawn a new
      // key/identity every time. Only a genuinely brand-new project mints a
      // fresh one, instead of relying on a shared operator secret.
      const [existingKeyRow] = await sql<{ api_key: string }[]>`
        SELECT api_key FROM eval_projects WHERE id = ${projectId} AND org_id = ${orgId}
        ORDER BY updated_at DESC LIMIT 1
      `;
      let apiKey = explicitApiKey ?? existingKeyRow?.api_key;
      let mintedApiKey: string | undefined;
      if (!apiKey) {
        const minted = await authService.createApiKey(
          { name: `${name} (auto-generated)`, orgId },
          identity,
        );
        apiKey = minted.secret;
        mintedApiKey = minted.secret;
      }

      const [saved] = await sql<{
        id: string;
        name: string;
        bookmarked: boolean;
        updated_at: Date;
      }[]>`
        INSERT INTO eval_projects (api_key, id, name, description, bookmarked, org_id, created_by_user_id, created_at, updated_at)
        VALUES (${apiKey}, ${projectId}, ${name}, ${description}, ${bookmarkedInput}, ${orgId}, ${identity.userId}, ${now}, ${now})
        ON CONFLICT (api_key, id)
        DO UPDATE
          SET name = EXCLUDED.name,
              description = EXCLUDED.description,
              updated_at = EXCLUDED.updated_at,
              created_by_user_id = COALESCE(eval_projects.created_by_user_id, EXCLUDED.created_by_user_id)
        RETURNING id, name, bookmarked, updated_at
      `;

      projectCache.clear();
      const savedProjectId = saved?.id ?? projectId;
      const metadata = await loadProjectListMetadata(sql, [savedProjectId]);
      return c.json({
        projectId: savedProjectId,
        name: saved?.name ?? name,
        bookmarked: saved?.bookmarked ?? bookmarkedInput,
        updatedAt: (saved?.updated_at ?? now).toISOString(),
        owner: metadata.get(savedProjectId)?.owner ?? null,
        // Only present the one time a key was just minted for this project —
        // same "shown once at creation" rule as POST /auth/api-keys.
        ...(mintedApiKey ? { apiKey: mintedApiKey } : {}),
      });
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }
  });

  app.patch('/api/projects/:projectId/bookmark', async (c) => {
    try {
      const projectId = normalizeProjectId(c.req.param('projectId') ?? '');
      if (!projectId) {
        return c.json({ error: 'projectId is required' }, 400);
      }

      const body = await c.req.json().catch(() => ({})) as {
        bookmarked?: unknown;
      };
      if (typeof body.bookmarked !== 'boolean') {
        return c.json({ error: 'bookmarked must be a boolean' }, 400);
      }

      const explicitApiKey = c.get('apiKey');
      const now = new Date();

      if (!sql) {
        const memoryApiKey = explicitApiKey ?? '';
        const memoryProjects = getMemoryProjects(memoryApiKey);
        const existing = memoryProjects.get(projectId);
        const saved: MemoryProject = {
          id: projectId,
          name: existing?.name ?? formatProjectName(projectId),
          description: existing?.description ?? '',
          bookmarked: body.bookmarked,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        memoryProjects.set(projectId, saved);
        projectCache.clear();
        return c.json({
          projectId: saved.id,
          name: saved.name,
          bookmarked: saved.bookmarked,
          updatedAt: saved.updatedAt.toISOString(),
        });
      }

      await ensureEvalProjectsTable(sql);

      const identity = c.get('identity') as AuthenticatedIdentity;
      // Look up by projectId alone (not a specific api_key) so this finds the
      // project regardless of which key it was originally created under.
      const [existingRow] = await sql<{ api_key: string; org_id: string | null }[]>`
        SELECT api_key, org_id FROM eval_projects WHERE id = ${projectId}
        ORDER BY updated_at DESC LIMIT 1
      `;

      let saved: { id: string; name: string; bookmarked: boolean; updated_at: Date } | undefined;
      let mintedApiKey: string | undefined;
      if (existingRow?.org_id) {
        // Project already exists — this is just a bookmark toggle, not a
        // create, so keep its existing api_key/org_id untouched (only an
        // org-admin may act on it).
        await authService.requireOrgRole(identity, existingRow.org_id, 'admin');
        [saved] = await sql<{ id: string; name: string; bookmarked: boolean; updated_at: Date }[]>`
          UPDATE eval_projects
          SET bookmarked = ${body.bookmarked}, updated_at = ${now}
          WHERE api_key = ${existingRow.api_key} AND id = ${projectId}
          RETURNING id, name, bookmarked, updated_at
        `;
      } else {
        // No project at this id yet — bookmarking one that doesn't exist
        // creates it, same as POST /api/projects, so it needs the same org
        // resolution and the same real-key-instead-of-shared-secret rule.
        const orgId = await resolveOrgIdForNewProject({
          sql,
          authService,
          identity,
          apiKey: explicitApiKey ?? '',
        });
        let apiKey = explicitApiKey;
        if (!apiKey) {
          const minted = await authService.createApiKey(
            { name: `${formatProjectName(projectId)} (auto-generated)`, orgId },
            identity,
          );
          apiKey = minted.secret;
          mintedApiKey = minted.secret;
        }
        [saved] = await sql<{ id: string; name: string; bookmarked: boolean; updated_at: Date }[]>`
          INSERT INTO eval_projects (api_key, id, name, description, bookmarked, org_id, created_at, updated_at)
          VALUES (${apiKey}, ${projectId}, ${formatProjectName(projectId)}, '', ${body.bookmarked}, ${orgId}, ${now}, ${now})
          ON CONFLICT (api_key, id)
          DO UPDATE
            SET bookmarked = EXCLUDED.bookmarked,
                updated_at = EXCLUDED.updated_at
          RETURNING id, name, bookmarked, updated_at
        `;
      }

      projectCache.clear();
      return c.json({
        projectId: saved?.id ?? projectId,
        name: saved?.name ?? formatProjectName(projectId),
        bookmarked: saved?.bookmarked ?? body.bookmarked,
        updatedAt: (saved?.updated_at ?? now).toISOString(),
        ...(mintedApiKey ? { apiKey: mintedApiKey } : {}),
      });
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }
  });

  // ─── List spans for a project (bulk — avoids N+1 trace detail fetches) ───
  app.get('/api/projects/:projectId/spans', async (c) => {
    const projectId = normalizeProjectId(c.req.param('projectId') ?? '');
    if (!projectId) {
      return c.json({ error: 'projectId is required' }, 400);
    }

    const limit = Math.min(Number(c.req.query('limit') ?? '5000'), 20_000);
    const offset = Math.max(Number(c.req.query('offset') ?? '0'), 0);
    const lookback = c.req.query('lookback') ?? '14d';
    const lookbackMs = parseLookback(lookback);
    const apiKey = c.get('apiKey') ?? '';
    const identity = c.get('identity') as AuthenticatedIdentity;

    try {
      await authService.requireProjectRole(identity, projectId, 'viewer');
    } catch (e) {
      return dashboardErrorResponse(c, e);
    }

    const since =
      lookbackMs == null ? new Date(0) : new Date(Date.now() - lookbackMs);
    const until = new Date();

    const clickhouse = getClickHouseClient();
    if (clickhouse) {
      try {
        const [spans, total] = await Promise.all([
          listProjectSpansFromClickHouse({
            client: clickhouse,
            projectId,
            apiKey,
            projectScoped: true,
            since,
            until,
            limit,
            offset,
          }),
          countProjectSpansFromClickHouse({
            client: clickhouse,
            projectId,
            apiKey,
            projectScoped: true,
            since,
            until,
          }),
        ]);
        return c.json({ spans, total });
      } catch (error) {
        console.warn('[dashboard] ClickHouse span list failed; falling back to Postgres', error);
      }
    }

    if (!sql) {
      return c.json({ spans: [], total: 0 });
    }

    const projectIds = expandProjectIdsForQuery(projectId);
    const lookbackFilter =
      lookbackMs == null ? sql`` : sql`AND t.started_at >= ${since}`;
    const [rows, countRows] = await Promise.all([
      sql<
        {
          id: string;
          trace_id: string;
          sequence: string;
          name: string;
          latency_ms: string;
          error: string | null;
          started_at: Date;
        }[]
      >`
        SELECT s.id, s.trace_id, s.sequence, s.name, s.latency_ms, s.error, s.started_at
        FROM trace_steps s
        INNER JOIN traces t ON t.id = s.trace_id
        WHERE t.project_id IN ${sql(projectIds)}
          ${lookbackFilter}
        ORDER BY s.started_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `,
      sql<{ total: string }[]>`
        SELECT COUNT(*)::text AS total
        FROM trace_steps s
        INNER JOIN traces t ON t.id = s.trace_id
        WHERE t.project_id IN ${sql(projectIds)}
          ${lookbackFilter}
      `,
    ]);

    return c.json({
      total: Number(countRows[0]?.total ?? 0),
      spans: rows.map((row) => ({
        traceId: row.trace_id,
        spanId: row.id,
        sequence: Number(row.sequence),
        operationName: row.name,
        durationMs: Math.max(1, Number(row.latency_ms)),
        status: row.error ? 'error' : 'ok',
        startedAt: row.started_at.toISOString(),
      })),
    });
  });

  // ─── Get trace detail ──────────────────────────────────────────────────────
  app.get('/api/traces/:traceId', async (c) => {
    const apiKey = c.get('apiKey') ?? '';
    const traceId = c.req.param('traceId') as TraceId;
    const identity = c.get('identity') as AuthenticatedIdentity;

    try {
      // Ownership by api_key alone isn't a real tenant boundary for a
      // session-cookie caller (it resolves to the shared dashboard key,
      // same as every other browser caller) — the trace must also belong
      // to a project the caller's own identity has access to. Fetched
      // fresh on every request, cache hit or not, so a cached lookup can
      // never skip this check for a different caller.
      const trace = await useCases.getTrace.execute({
        traceId,
        apiKey,
        projectScoped: true,
      });
      await authService.requireProjectRole(identity, trace.projectId, 'viewer');

      const detailCacheKey = `${trace.projectId}::${traceId}`;
      const cached = getFromCache(detailCache, detailCacheKey);
      if (cached) {
        return c.json(cached);
      }

      const payload = toSpanDetail(trace);
      setCache(detailCache, detailCacheKey, payload);
      return c.json(payload);
    } catch (e) {
      if (e instanceof TraceNotFoundError) return c.json({ error: 'Trace not found' }, 404);
      return dashboardErrorResponse(c, e);
    }
  });

  return app;
}
