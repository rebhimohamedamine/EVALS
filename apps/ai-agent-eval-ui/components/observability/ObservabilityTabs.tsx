"use client";

import { Bell, ChartColumnBig, FileText, Share2 } from "lucide-react";

import { cn } from "@/lib/utils";

const tabs = [
  { key: "logs", label: "Logs", icon: FileText },
  { key: "trends", label: "Trends", icon: ChartColumnBig },
  { key: "agent-graph", label: "Agent map", icon: Share2 },
  { key: "alerts", label: "Alerts", icon: Bell },
] as const;

export type ObservabilityTabKey = (typeof tabs)[number]["key"];

type ObservabilityTabsProps = {
  activeTab: ObservabilityTabKey;
  onTabChange: (tab: ObservabilityTabKey) => void;
};

export function ObservabilityTabs({ activeTab, onTabChange }: ObservabilityTabsProps) {
  return (
    <nav className="border-b border-gray-200 bg-white px-1">
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Observability views">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.key === activeTab;

          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-test={`observability-tab-${tab.key}`}
              onClick={() => {
                if (tab.key !== activeTab) onTabChange(tab.key);
              }}
              className={cn(
                "inline-flex items-center border-b-2 px-3 py-3 text-sm font-medium transition-colors",
                isActive
                  ? "border-blue-500 text-gray-900"
                  : "border-transparent text-gray-500 hover:text-gray-800",
              )}
            >
              <Icon className="mr-2 h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
