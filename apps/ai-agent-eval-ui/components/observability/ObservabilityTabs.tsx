import Link from "next/link";
import { Bell, ChartColumnBig, FileText, Share2 } from "lucide-react";

import { cn } from "@/lib/utils";

const tabs = [
  { key: "logs", label: "Logs", icon: FileText },
  { key: "trends", label: "Trends", icon: ChartColumnBig },
  { key: "agent-graph", label: "Agent graph", icon: Share2 },
  { key: "alerts", label: "Alerts", icon: Bell },
] as const;

type ObservabilityTabKey = (typeof tabs)[number]["key"];

type ObservabilityTabsProps = {
  projectId: string;
  streamId: string;
  activeTab: ObservabilityTabKey;
};

export function ObservabilityTabs({ projectId, streamId, activeTab }: ObservabilityTabsProps) {
  return (
    <nav className="border-b border-gray-200 bg-white px-1">
      <div className="flex flex-wrap gap-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.key === activeTab;
          const href =
            tab.key === "logs"
              ? `/dashboard/projects/${projectId}/observability/${streamId}`
              : `/dashboard/projects/${projectId}/observability/${streamId}?tab=${tab.key}`;

          return (
            <Link
              key={tab.key}
              href={href}
              className={cn(
                "inline-flex items-center border-b-2 px-3 py-3 text-sm font-medium transition-colors",
                isActive
                  ? "border-blue-500 text-gray-900"
                  : "border-transparent text-gray-500 hover:text-gray-800",
              )}
            >
              <Icon className="mr-2 h-4 w-4" />
              {tab.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
