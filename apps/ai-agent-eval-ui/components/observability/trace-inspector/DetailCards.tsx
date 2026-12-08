"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import SyntaxHighlighter from "react-syntax-highlighter/dist/esm/prism-light";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";
import { cn } from "@/lib/utils";
import type { DashboardSpan } from "@/types/observability";
import { parseSuggestionMarkers } from "./tree-model";

SyntaxHighlighter.registerLanguage("json", json);

export function DetailCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border" style={{ borderColor: "var(--line)", background: "var(--card)" }}>
      <header
        className="flex items-center justify-between gap-2 px-3 py-2"
        style={{ borderBottom: "1px solid var(--line)" }}
      >
        <h3 className="text-[12.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--muted)" }}>
          {title}
        </h3>
        {action}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

function safeParseJson(raw: string): unknown | null {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

function SuggestionChips({ suggestions, onAskEvi }: { suggestions: string[]; onAskEvi: (seedMessage: string) => void }) {
  if (suggestions.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {suggestions.map((suggestion, index) => (
        <button
          key={index}
          type="button"
          onClick={() => onAskEvi(suggestion)}
          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition-colors hover:bg-[var(--sel)]"
          style={{ borderColor: "var(--okline)", color: "var(--accent)" }}
          title={suggestion}
        >
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          <span className="max-w-[220px] truncate">{suggestion}</span>
        </button>
      ))}
    </div>
  );
}

/** Renders one value either as Markdown prose or formatted/raw JSON, with a
 * toggle when the value parses as JSON, and extracts `{{suggestion: ...}}`
 * markers into clickable chips that seed the Evi assistant — never leaving
 * the raw marker syntax visible to the reader. */
export function InputOutputCard({
  title,
  rawValue,
  onAskEvi,
}: {
  title: "Input" | "Output";
  rawValue: string | undefined;
  onAskEvi: (seedMessage: string) => void;
}) {
  const { body, suggestions } = useMemo(() => parseSuggestionMarkers(rawValue ?? ""), [rawValue]);
  const parsedJson = useMemo(() => safeParseJson(body), [body]);
  const [format, setFormat] = useState<"formatted" | "raw">("formatted");

  if (!rawValue || body.trim().length === 0) {
    return (
      <DetailCard title={title}>
        <p className="text-[13px]" style={{ color: "var(--muted)" }}>
          No {title.toLowerCase()} captured.
        </p>
      </DetailCard>
    );
  }

  const action = parsedJson ? (
    <div className="flex items-center gap-1 text-[11.5px]" style={{ color: "var(--muted)" }}>
      <button
        type="button"
        onClick={() => setFormat("formatted")}
        className={cn("rounded px-1.5 py-0.5", format === "formatted" && "font-semibold")}
        style={format === "formatted" ? { background: "var(--mono)", color: "var(--text)" } : undefined}
      >
        Formatted
      </button>
      <button
        type="button"
        onClick={() => setFormat("raw")}
        className={cn("rounded px-1.5 py-0.5", format === "raw" && "font-semibold")}
        style={format === "raw" ? { background: "var(--mono)", color: "var(--text)" } : undefined}
      >
        Raw
      </button>
    </div>
  ) : undefined;

  return (
    <DetailCard title={title} action={action}>
      {parsedJson ? (
        format === "formatted" ? (
          <SyntaxHighlighter
            language="json"
            style={vscDarkPlus}
            wrapLongLines
            customStyle={{ margin: 0, padding: 0, background: "transparent", fontSize: "12.5px" }}
          >
            {JSON.stringify(parsedJson, null, 2)}
          </SyntaxHighlighter>
        ) : (
          <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-[12.5px]">{body}</pre>
        )
      ) : (
        <div className="prose-sm max-w-none text-[13.5px] leading-6">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{body}</ReactMarkdown>
        </div>
      )}
      <SuggestionChips suggestions={suggestions} onAskEvi={onAskEvi} />
    </DetailCard>
  );
}

function extractTokenCounts(attributes: Record<string, string>): { prompt: number; completion: number } | null {
  let prompt = 0;
  let completion = 0;
  let found = false;

  for (const [key, rawValue] of Object.entries(attributes)) {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) continue;
    if (/(prompt|input)[._-]?tokens?/i.test(key)) {
      prompt += value;
      found = true;
    } else if (/(completion|output)[._-]?tokens?/i.test(key)) {
      completion += value;
      found = true;
    }
  }

  return found ? { prompt, completion } : null;
}

export function TokenUsageCard({ span }: { span: DashboardSpan }) {
  const counts = extractTokenCounts(span.attributes);

  return (
    <DetailCard title="Token usage">
      {counts ? (
        <div className="flex items-center gap-4 text-[13px]">
          <div>
            <div className="font-mono text-[15px] font-semibold">{counts.prompt.toLocaleString()}</div>
            <div style={{ color: "var(--muted)" }}>Prompt</div>
          </div>
          <div>
            <div className="font-mono text-[15px] font-semibold">{counts.completion.toLocaleString()}</div>
            <div style={{ color: "var(--muted)" }}>Completion</div>
          </div>
          <div>
            <div className="font-mono text-[15px] font-semibold">{(counts.prompt + counts.completion).toLocaleString()}</div>
            <div style={{ color: "var(--muted)" }}>Total</div>
          </div>
        </div>
      ) : (
        <p className="text-[13px]" style={{ color: "var(--muted)" }}>
          This span did not report token counts.
        </p>
      )}
    </DetailCard>
  );
}

export function EvaluationCard({ metricItems }: { metricItems: Array<{ label: string; value?: string | number | boolean | null; tone?: "default" | "good" | "bad" | "muted" }> }) {
  if (metricItems.length === 0) {
    return (
      <DetailCard title="Evaluation">
        <p className="text-[13px]" style={{ color: "var(--muted)" }}>
          — not yet evaluated —
        </p>
      </DetailCard>
    );
  }

  return (
    <DetailCard title="Evaluation">
      <div className="flex flex-wrap gap-1.5">
        {metricItems.map((item) => (
          <span
            key={item.label}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] font-medium"
            style={{
              background: item.tone === "bad" ? "#fdecea" : item.tone === "good" ? "var(--okline)" : "var(--mono)",
              color: item.tone === "bad" ? "#c62828" : "var(--text)",
            }}
          >
            {item.label}: {item.value === null || item.value === undefined || item.value === "" ? "—" : String(item.value)}
          </span>
        ))}
      </div>
    </DetailCard>
  );
}

export function GroupedStepsCard({ items, onSelectSpan }: { items: DashboardSpan[]; onSelectSpan: (spanId: string) => void }) {
  return (
    <DetailCard title={`Grouped steps · ${items.length}`}>
      <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
        {items.map((item) => (
          <li key={item.spanId}>
            <button
              type="button"
              onClick={() => onSelectSpan(item.spanId)}
              className="flex w-full items-center justify-between gap-2 py-1.5 text-left text-[13px] hover:underline"
            >
              <span className="truncate">{item.operationName}</span>
              <span className="shrink-0 font-mono text-[12px]" style={{ color: "var(--muted)" }}>
                {item.durationMs < 1 ? "<1 ms" : `${Math.round(item.durationMs)} ms`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </DetailCard>
  );
}
