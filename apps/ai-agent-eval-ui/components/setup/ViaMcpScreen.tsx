"use client";

import { useMemo, useState } from "react";

import { CopyableBlock } from "@/components/setup/CopyableBlock";
import { SelectableCard } from "@/components/setup/SelectableCard";
import { MCP_CLIENTS, type McpClientId } from "@/lib/setup/catalog";
import { buildMcpJsonString } from "@/lib/setup/snippets";

type ViaMcpScreenProps = {
  projectId: string;
  apiKey: string | null;
  baseUrl: string;
};

export function ViaMcpScreen({ projectId, apiKey, baseUrl }: ViaMcpScreenProps) {
  const [clientId, setClientId] = useState<McpClientId>("cursor");
  const client = MCP_CLIENTS.find((item) => item.id === clientId) ?? MCP_CLIENTS[0];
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
    <div className="mx-auto w-full max-w-4xl" data-test="setup-via-mcp">
      <h1 className="text-xl font-semibold text-gray-950">Connect via MCP</h1>
      <p className="mt-1 text-[13px] text-gray-500">
        Connect any MCP client to the Evals HTTP endpoint at <code>/mcp</code>.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-gray-500">
            Select your app
          </p>
          <div className="space-y-2">
            {MCP_CLIENTS.map((item) => (
              <SelectableCard
                key={item.id}
                title={item.label}
                description={item.configPath}
                selected={item.id === clientId}
                onClick={() => setClientId(item.id)}
                testId={`setup-mcp-client-${item.id}`}
              />
            ))}
          </div>

          <div className="mt-6">
            <p className="mb-2 text-[13px] font-semibold text-gray-900">
              Connect {client.label}
            </p>
            <ol className="list-decimal space-y-2 pl-5 text-[13px] text-gray-600">
              {client.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-3 text-[12px] text-gray-400">Compatible with other MCP clients.</p>
          </div>
        </div>

        <div>
          <CopyableBlock label={`Your MCP config (${client.configPath})`} value={mcpJson} testId="setup-mcp-json" />
        </div>
      </div>
    </div>
  );
}
