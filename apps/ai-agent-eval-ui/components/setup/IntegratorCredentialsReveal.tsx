"use client";

import { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { getApiBaseUrl } from "@/lib/api/auth-headers";
import { buildEvalEnv, buildMcpJsonString } from "@/lib/setup/snippets";

type IntegratorCredentialsRevealProps = {
  apiKey: string;
  projectId?: string | null;
  baseUrl?: string | null;
  title?: string;
  description?: string;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
};

type CopiedField = "env" | "mcp" | "key" | null;

export function IntegratorCredentialsReveal({
  apiKey,
  projectId = null,
  baseUrl,
  title = "Copy your integrator credentials",
  description = "This secret is shown once. Put it in your agent environment as EVAL_API_KEY — you will not be able to view it again.",
  onDismiss,
  dismissLabel = "Done",
  className,
}: IntegratorCredentialsRevealProps) {
  const [copied, setCopied] = useState<CopiedField>(null);

  const resolvedBaseUrl = baseUrl?.trim() || getApiBaseUrl();
  const envBlock = useMemo(
    () => buildEvalEnv({ apiKey, projectId, baseUrl: resolvedBaseUrl }),
    [apiKey, projectId, resolvedBaseUrl],
  );
  const mcpBlock = useMemo(
    () => buildMcpJsonString({ apiKey, projectId, baseUrl: resolvedBaseUrl }),
    [apiKey, projectId, resolvedBaseUrl],
  );

  async function copy(field: Exclude<CopiedField, null>, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(field);
    window.setTimeout(() => setCopied(null), 1500);
  }

  return (
    <div
      className={
        className ??
        "rounded-md border border-amber-200 bg-amber-50 p-4 text-amber-950"
      }
      data-test="integrator-credentials-reveal"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-[13px] font-semibold">{title}</p>
          <p className="mt-1 text-[12.5px] text-amber-900/80">{description}</p>
        </div>
        {onDismiss ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="shrink-0 text-amber-900 hover:bg-amber-100"
            onClick={onDismiss}
            data-test="integrator-credentials-dismiss"
          >
            {dismissLabel}
          </Button>
        ) : null}
      </div>

      <div className="space-y-3">
        <SnippetBlock
          label=".env"
          value={envBlock}
          copied={copied === "env"}
          onCopy={() => copy("env", envBlock)}
          testId="integrator-credentials-env"
        />
        <SnippetBlock
          label="MCP (Cursor / HTTP)"
          value={mcpBlock}
          copied={copied === "mcp"}
          onCopy={() => copy("mcp", mcpBlock)}
          testId="integrator-credentials-mcp"
        />
        <div className="flex items-center gap-2">
          <code
            className="flex-1 truncate rounded-md border border-amber-200 bg-white px-3 py-2 font-mono text-[12.5px] text-gray-900"
            data-test="integrator-credentials-key"
          >
            {apiKey}
          </code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 bg-white"
            onClick={() => copy("key", apiKey)}
            data-test="integrator-credentials-copy-key"
          >
            {copied === "key" ? (
              <Check className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Copy className="mr-1.5 h-3.5 w-3.5" />
            )}
            {copied === "key" ? "Copied" : "Copy key"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function SnippetBlock({
  label,
  value,
  copied,
  onCopy,
  testId,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
  testId: string;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-amber-900/70">
          {label}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 bg-white px-2 text-[12px]"
          onClick={onCopy}
          data-test={`${testId}-copy`}
        >
          {copied ? (
            <Check className="mr-1 h-3.5 w-3.5" />
          ) : (
            <Copy className="mr-1 h-3.5 w-3.5" />
          )}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre
        className="overflow-x-auto rounded-md border border-amber-200 bg-white p-3 font-mono text-[12px] leading-5 text-gray-900"
        data-test={testId}
      >
        {value}
      </pre>
    </div>
  );
}
