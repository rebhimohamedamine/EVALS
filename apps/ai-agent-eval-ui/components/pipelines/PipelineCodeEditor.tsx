"use client";

import { useEffect, useState } from "react";
import { Edit2, X } from "lucide-react";
import { Light as SyntaxHighlighter } from "react-syntax-highlighter";
import python from "react-syntax-highlighter/dist/esm/languages/hljs/python";
import typescript from "react-syntax-highlighter/dist/esm/languages/hljs/typescript";
import { vs2015 } from "react-syntax-highlighter/dist/esm/styles/hljs";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  VariableInsertMenu,
  type PipelineVariableOption,
} from "./PipelineVariableInsert";

SyntaxHighlighter.registerLanguage("python", python);
SyntaxHighlighter.registerLanguage("typescript", typescript);

export type CodeNodeLanguage = "python" | "typescript";

export const CODE_LANGUAGE_OPTIONS: Array<{
  id: CodeNodeLanguage;
  label: string;
  extension: string;
}> = [
  { id: "python", label: "Python", extension: "py" },
  { id: "typescript", label: "TypeScript", extension: "ts" },
];

export function defaultCodeForLanguage(language: CodeNodeLanguage) {
  if (language === "python") {
    return [
      "# `input` is the connected upstream payload.",
      "# Assign `output` (dict) — it becomes this node's result.",
      "output = {",
      '  "result": input,',
      "}",
      "",
    ].join("\n");
  }
  return [
    "// `input` is the connected upstream payload.",
    "// Return an object — it becomes this node's result.",
    "return {",
    "  result: input,",
    "};",
    "",
  ].join("\n");
}

export function normalizeCodeLanguage(value: unknown): CodeNodeLanguage {
  if (value === "python") return "python";
  if (value === "typescript" || value === "javascript" || value === "ts") {
    return "typescript";
  }
  return "python";
}

type PipelineCodeEditorProps = {
  code: string;
  language: CodeNodeLanguage;
  variables?: PipelineVariableOption[];
  /** When true, hide language toggles (LangWatch code agents are Python-only). */
  pythonOnly?: boolean;
  fileName?: string;
  onCodeChange: (code: string) => void;
  onLanguageChange: (language: CodeNodeLanguage) => void;
};

function insertAtCaret(current: string, token: string, caret = current.length) {
  const start = Math.max(0, Math.min(caret, current.length));
  return {
    next: `${current.slice(0, start)}${token}${current.slice(start)}`,
    caret: start + token.length,
  };
}

export function PipelineCodeEditor({
  code,
  language,
  variables = [],
  pythonOnly = false,
  fileName,
  onCodeChange,
  onLanguageChange,
}: PipelineCodeEditorProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(code);
  const effectiveLanguage = pythonOnly ? "python" : language;
  const option =
    CODE_LANGUAGE_OPTIONS.find((item) => item.id === effectiveLanguage) ??
    CODE_LANGUAGE_OPTIONS[0]!;
  const tabName = fileName ?? `Code.${option.extension}`;

  useEffect(() => {
    if (open) setDraft(code);
  }, [code, open]);

  function save(closeAfter: boolean) {
    onCodeChange(draft);
    if (closeAfter) setOpen(false);
  }

  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          {pythonOnly ? (
            <span className="text-[12px] font-medium text-gray-500">Python</span>
          ) : (
            <div className="flex rounded-md border border-gray-200 bg-gray-50 p-0.5">
              {CODE_LANGUAGE_OPTIONS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onLanguageChange(item.id)}
                  className={cn(
                    "rounded px-2.5 py-1 text-[12px] font-medium transition-colors",
                    language === item.id
                      ? "bg-white text-gray-900 shadow-sm"
                      : "text-gray-500 hover:text-gray-800",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-gray-700 hover:bg-gray-50"
          >
            <Edit2 className="h-3.5 w-3.5" />
            Edit
          </button>
        </div>

        <button
          type="button"
          onClick={() => setOpen(true)}
          className="group relative block w-full overflow-hidden rounded-md border border-gray-200 bg-[#1E1E1E] text-left"
          aria-label="Edit code"
        >
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/0 opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-[12px] font-medium text-gray-900 shadow">
              <Edit2 className="h-3.5 w-3.5" />
              Edit
            </span>
          </div>
          <div className="max-h-[200px] overflow-auto">
            <SyntaxHighlighter
              language={
                effectiveLanguage === "python" ? "python" : "typescript"
              }
              style={vs2015}
              customStyle={{
                margin: 0,
                padding: "12px 14px",
                background: "#1E1E1E",
                fontSize: "12px",
                lineHeight: "1.5",
                minHeight: "120px",
              }}
              wrapLongLines
            >
              {code.trim().length > 0
                ? code
                : defaultCodeForLanguage(effectiveLanguage)}
            </SyntaxHighlighter>
          </div>
        </button>
      </div>

      {open ? (
        <div className="fixed inset-0 z-[80] flex flex-col bg-[#1E1E1E]">
          <div className="flex items-center justify-between border-b border-[#2D2D2D] bg-[#252526] px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex items-center gap-2 rounded-t-md border border-b-0 border-[#2D2D2D] bg-[#1E1E1E] px-3 py-1.5 text-[12px] text-gray-200">
                <span className="font-mono">{tabName}</span>
              </div>
              {pythonOnly ? null : (
                <div className="flex rounded-md border border-[#3C3C3C] bg-[#2D2D2D] p-0.5">
                  {CODE_LANGUAGE_OPTIONS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onLanguageChange(item.id);
                        if (draft.trim().length === 0) {
                          setDraft(defaultCodeForLanguage(item.id));
                        }
                      }}
                      className={cn(
                        "rounded px-2.5 py-1 text-[11px] font-medium",
                        language === item.id
                          ? "bg-[#1E1E1E] text-white"
                          : "text-gray-400 hover:text-gray-200",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {variables.length > 0 ? (
                <div className="[&_button]:border-[#3C3C3C] [&_button]:bg-[#2D2D2D] [&_button]:text-gray-200">
                  <VariableInsertMenu
                    variables={variables}
                    mode="template"
                    onInsert={(token: string) => {
                      setDraft((current) => insertAtCaret(current, token).next);
                    }}
                  />
                </div>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded p-1.5 text-gray-400 hover:bg-[#3C3C3C] hover:text-white"
                aria-label="Close editor"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-[#1E1E1E] px-4 py-3 font-mono text-[13px] leading-6 text-gray-100 outline-none"
            onKeyDown={(event) => {
              const meta = event.metaKey || event.ctrlKey;
              if (meta && event.key.toLowerCase() === "s") {
                event.preventDefault();
                save(false);
              }
              if (meta && event.key === "Enter") {
                event.preventDefault();
                save(true);
              }
            }}
          />

          <div className="flex items-center justify-between border-t border-[#2D2D2D] bg-[#007ACC] px-3 py-1.5 text-[11px] text-white">
            <div className="flex items-center gap-4">
              <span className="capitalize">{option.label}</span>
              <span>UTF-8</span>
              <span>Spaces: 2</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => save(false)}
                className="h-7 border-white/40 bg-transparent px-3 text-[11px] text-white hover:bg-white/10"
              >
                Save
              </Button>
              <Button
                type="button"
                onClick={() => save(true)}
                className="h-7 bg-white px-3 text-[11px] text-[#007ACC] hover:bg-gray-100"
              >
                Save & Close
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
