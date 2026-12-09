"use client";

import { useMemo, useState } from "react";
import { Copy, Check } from "lucide-react";

import { CopyableBlock } from "@/components/setup/CopyableBlock";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  buildSetupSkills,
  type CodingAgentTab,
} from "@/lib/setup/catalog";
import { buildMcpJsonString } from "@/lib/setup/snippets";

type ViaCodingAgentScreenProps = {
  projectId: string;
  apiKey: string | null;
  baseUrl: string;
};

export function ViaCodingAgentScreen({
  projectId,
  apiKey,
  baseUrl,
}: ViaCodingAgentScreenProps) {
  const [tab, setTab] = useState<CodingAgentTab>("prompt");
  const skills = useMemo(() => buildSetupSkills(projectId), [projectId]);
  const mcpJson = useMemo(
    () =>
      buildMcpJsonString({
        apiKey: apiKey ?? "<EVAL_API_KEY>",
        projectId,
        baseUrl,
      }),
    [apiKey, projectId, baseUrl],
  );

  return (
    <div className="mx-auto w-full max-w-3xl" data-test="setup-via-coding-agent">
      <h1 className="text-xl font-semibold text-gray-950">Via Coding Agent</h1>
      <p className="mt-1 text-[13px] text-gray-500">
        Pick how you want to work with Evals in your coding agent.
      </p>

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as CodingAgentTab)}
        className="mt-6"
      >
        <TabsList className="rounded-full border border-gray-200 bg-gray-50 px-1 py-1">
          <TabsTrigger value="prompt" className="rounded-full px-3 data-[state=active]:bg-white">
            Prompt
          </TabsTrigger>
          <TabsTrigger value="skill" className="rounded-full px-3 data-[state=active]:bg-white">
            Skill
          </TabsTrigger>
          <TabsTrigger value="mcp" className="rounded-full px-3 data-[state=active]:bg-white">
            MCP
          </TabsTrigger>
        </TabsList>

        <TabsContent value="prompt">
          <p className="mb-4 text-[13px] text-gray-500">
            Zero setup. Copy a prompt, paste it into your coding agent, and it handles everything
            from there.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {skills.map((skill) => (
              <CopyRow
                key={skill.id}
                label={skill.label}
                value={skill.prompt}
                testId={`setup-prompt-${skill.id}`}
              />
            ))}
          </div>
        </TabsContent>

        <TabsContent value="skill">
          <p className="mb-2 text-[13px] text-gray-500">
            Reusable slash commands you can invoke from your coding agent.
          </p>
          <p className="mb-4 text-[12px] text-amber-800">
            Install targets publish in Phase 2 (`evals/evals-skills`). Commands below match the
            in-repo `skills/` modules today.
          </p>
          <div className="space-y-2">
            {skills.map((skill) => (
              <div
                key={skill.id}
                className="rounded-lg border border-gray-200 bg-white px-4 py-3"
                data-test={`setup-skill-${skill.id}`}
              >
                <p className="text-[13px] font-semibold text-gray-900">{skill.label}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="rounded bg-orange-50 px-2 py-0.5 font-mono text-[12px] text-orange-800">
                    {skill.slashCommand}
                  </code>
                  <CopyInline value={skill.installCommand} testId={`setup-skill-install-${skill.id}`} />
                </div>
                <pre className="mt-2 overflow-x-auto rounded-md bg-gray-950 px-3 py-2 font-mono text-[11.5px] text-gray-100">
                  {skill.installCommand}
                </pre>
              </div>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="mcp">
          <p className="mb-4 text-[13px] text-gray-500">
            Point your coding agent at the HTTP MCP endpoint. Mint a key above if the placeholder
            is still showing.
          </p>
          <CopyableBlock label="mcp.json" value={mcpJson} testId="setup-coding-agent-mcp" />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function CopyRow({
  label,
  value,
  testId,
}: {
  label: string;
  value: string;
  testId: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 text-left transition-colors hover:border-[#1F4B4A]/40"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
      data-test={testId}
    >
      <span className="text-[13px] font-medium text-gray-900">{label}</span>
      {copied ? (
        <Check className="h-4 w-4 shrink-0 text-emerald-600" />
      ) : (
        <Copy className="h-4 w-4 shrink-0 text-gray-400" />
      )}
    </button>
  );
}

function CopyInline({ value, testId }: { value: string; testId: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 px-2 text-[12px]"
      onClick={() => void navigator.clipboard.writeText(value)}
      data-test={testId}
    >
      <Copy className="mr-1 h-3.5 w-3.5" />
      Copy install
    </Button>
  );
}
