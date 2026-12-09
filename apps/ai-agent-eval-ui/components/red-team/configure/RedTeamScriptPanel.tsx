"use client";

import { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { RedTeamScripts } from "@/lib/red-team/run-scripts";

type ScriptLanguage = "typescript" | "python";

type RedTeamScriptPanelProps = {
  scripts: RedTeamScripts;
  summary: string;
  onClose: () => void;
};

const FILE_NAMES: Record<ScriptLanguage, string> = {
  typescript: "red-team.ts",
  python: "red_team.py",
};

export function RedTeamScriptPanel({ scripts, summary, onClose }: RedTeamScriptPanelProps) {
  const [language, setLanguage] = useState<ScriptLanguage>("typescript");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(scripts[language]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" data-test="red-team-script-panel">
      <button
        type="button"
        aria-label="Close panel"
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-label="Red-team run scripts"
        className="relative flex h-full w-full max-w-2xl flex-col bg-white shadow-xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-gray-900">Run this red-team eval</h2>
            <p className="mt-1 text-xs text-gray-500">{summary}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </header>

        <div className="space-y-2 border-b border-gray-200 bg-gray-50 px-5 py-3 text-xs text-gray-600">
          <p>
            Copy the script, replace the agent placeholder with a call to your agent, and run it.
            The run appears in the <span className="font-medium">Live</span> tab as it executes.
          </p>
        </div>

        <Tabs
          value={language}
          onValueChange={(value) => {
            setLanguage(value as ScriptLanguage);
            setCopied(false);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex items-center justify-between gap-3 px-5 pt-3">
            <TabsList>
              <TabsTrigger value="typescript">TypeScript</TabsTrigger>
              <TabsTrigger value="python">Python</TabsTrigger>
            </TabsList>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleCopy()}>
              {copied ? (
                <Check className="mr-2 h-4 w-4 text-emerald-600" />
              ) : (
                <Copy className="mr-2 h-4 w-4" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>

          {(Object.keys(FILE_NAMES) as ScriptLanguage[]).map((lang) => (
            <TabsContent key={lang} value={lang} className="mt-3 min-h-0 flex-1 overflow-auto px-5 pb-5">
              <p className="mb-2 font-mono text-[11px] text-gray-400">{FILE_NAMES[lang]}</p>
              <pre className="overflow-x-auto rounded-lg bg-gray-900 p-4 text-xs leading-relaxed text-gray-100">
                <code>{scripts[lang]}</code>
              </pre>
            </TabsContent>
          ))}
        </Tabs>
      </aside>
    </div>
  );
}
