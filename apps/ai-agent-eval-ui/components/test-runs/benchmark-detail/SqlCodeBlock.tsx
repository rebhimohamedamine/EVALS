"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import SyntaxHighlighter from "react-syntax-highlighter/dist/esm/prism-light";
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";

import { cn } from "@/lib/utils";
import { ExecutionRowsMiniTable } from "./ExecutionRowsMiniTable";

SyntaxHighlighter.registerLanguage("sql", sql);

/** Editor-style SQL block: dark theme, line numbers, copy button, and —
 *  when this query's execution was captured — its returned rows rendered
 *  directly underneath the code, in the same card, like a notebook cell's
 *  output. Only registers the "sql" language + one theme (not the full
 *  prism bundle) to keep this out of the page's main bundle weight. */
export function SqlCodeBlock({
  label,
  code,
  className,
  results,
}: {
  label: string;
  code: string;
  className?: string;
  results?: { rows: Array<Record<string, unknown>>; totalCount: number };
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard permission denied/unavailable — button just won't flip to "Copied".
    }
  }

  return (
    <div className={cn("overflow-hidden rounded-card border border-gray-800 bg-[#1e1e1e]", className)}>
      <div className="flex items-center justify-between border-b border-gray-800 px-3 py-2">
        <span className="text-xs font-medium uppercase tracking-wide text-gray-400">{label}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={!code.trim()}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-gray-400 transition-colors hover:bg-white/5 hover:text-gray-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {code.trim() ? (
        <SyntaxHighlighter
          language="sql"
          style={vscDarkPlus}
          showLineNumbers
          wrapLongLines
          customStyle={{ margin: 0, padding: "12px", background: "transparent", fontSize: "12.5px" }}
          lineNumberStyle={{ color: "#6b7280", minWidth: "2em", userSelect: "none" }}
        >
          {code}
        </SyntaxHighlighter>
      ) : (
        <p className="px-3 py-4 text-sm text-gray-500">No output</p>
      )}
      {results ? (
        <div className="border-t border-gray-800 p-3 text-xs text-white">
          <ExecutionRowsMiniTable
            label={`Result (${results.totalCount})`}
            rows={results.rows}
            totalCount={results.totalCount}
          />
        </div>
      ) : null}
    </div>
  );
}
