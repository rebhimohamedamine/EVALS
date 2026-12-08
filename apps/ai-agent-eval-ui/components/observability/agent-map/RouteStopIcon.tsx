import { Bot, Sparkles, Wrench } from "lucide-react";
import type { RouteStopKind } from "./types";

const KIND_COLOR: Record<RouteStopKind, string> = {
  agent: "#64748b",
  llm: "#e8863d",
  tool: "#2a9d78",
};

const KIND_ICON: Record<RouteStopKind, typeof Bot> = {
  agent: Bot,
  llm: Sparkles,
  tool: Wrench,
};

type RouteStopIconProps = {
  kind: RouteStopKind;
  hasFailure: boolean;
  selected: boolean;
};

export function RouteStopIcon({ kind, hasFailure, selected }: RouteStopIconProps) {
  const Icon = KIND_ICON[kind];
  const color = KIND_COLOR[kind];

  return (
    <span className="relative inline-flex">
      <span
        className="flex h-9 w-9 items-center justify-center rounded-full text-white"
        style={{
          backgroundColor: color,
          boxShadow: selected ? `0 0 0 3px ${color}33` : undefined,
        }}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      {hasFailure ? (
        <span
          className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2"
          style={{ backgroundColor: "var(--red)", borderColor: "var(--card)" }}
          aria-hidden="true"
        />
      ) : null}
    </span>
  );
}
