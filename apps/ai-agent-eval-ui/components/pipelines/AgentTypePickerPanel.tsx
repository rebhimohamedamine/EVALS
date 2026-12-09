"use client";

import { Code2, Globe } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentType } from "./PipelineAgentConfig";

const AGENT_TYPES: Array<{
  type: AgentType;
  icon: typeof Globe;
  title: string;
  description: string;
}> = [
  {
    type: "http",
    icon: Globe,
    title: "HTTP Agent",
    description: "Connect to an external API endpoint to process requests",
  },
  {
    type: "code",
    icon: Code2,
    title: "Code Agent",
    description:
      "Write custom Python code to process inputs and generate outputs",
  },
];

type AgentTypePickerPanelProps = {
  onSelect: (type: AgentType) => void;
};

export function AgentTypePickerPanel({ onSelect }: AgentTypePickerPanelProps) {
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-[15px] font-semibold text-gray-900">
          Choose Agent Type
        </h3>
        <p className="mt-1 text-[13px] text-gray-500">
          Select the type of agent you want to create.
        </p>
      </div>

      <div className="space-y-3">
        {AGENT_TYPES.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.type}
              type="button"
              onClick={() => onSelect(item.type)}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border border-gray-200 bg-white p-4 text-left transition",
                "hover:border-blue-300 hover:bg-blue-50/60",
              )}
              data-test={`agent-type-${item.type}`}
            >
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-blue-50 text-blue-700">
                <Icon className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-gray-900">
                  {item.title}
                </span>
                <span className="mt-0.5 block text-[12px] leading-5 text-gray-500">
                  {item.description}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
