import { forwardRef } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { SpanKindIcon } from "./SpanKindIcon";
import { TimelineBar } from "./TimelineBar";
import type { SpanKind } from "./span-kind";

export const ROW_GRID_COLUMNS = "minmax(0,1fr) 190px 64px";
export const ROW_HEIGHT_PX = 38;

type SpanRowProps = {
  id: string;
  depth: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  isSelected: boolean;
  isError: boolean;
  kind: SpanKind;
  name: string;
  secondaryText?: string;
  leftPct: number;
  widthPct: number;
  barMuted?: boolean;
  barColor?: string;
  durationText: string;
  barTooltip: string;
  onToggleCollapse: () => void;
  onSelect: () => void;
  tabIndex?: number;
};

export const SpanRow = forwardRef<HTMLButtonElement, SpanRowProps>(function SpanRow(
  {
    id,
    depth,
    hasChildren,
    isCollapsed,
    isSelected,
    isError,
    kind,
    name,
    secondaryText,
    leftPct,
    widthPct,
    barMuted = false,
    barColor,
    durationText,
    barTooltip,
    onToggleCollapse,
    onSelect,
    tabIndex,
  },
  ref,
) {
  const style = isError ? "#c62828" : barColor;

  return (
    <button
      ref={ref}
      type="button"
      id={id}
      data-row-id={id}
      aria-pressed={isSelected}
      aria-expanded={hasChildren ? !isCollapsed : undefined}
      tabIndex={tabIndex}
      onClick={onSelect}
      style={{
        gridTemplateColumns: ROW_GRID_COLUMNS,
        height: ROW_HEIGHT_PX,
        background: isSelected ? "var(--sel)" : "transparent",
        boxShadow: isSelected ? "inset 3px 0 0 var(--accent)" : "none",
        borderBottom: "1px solid var(--line)",
      }}
      className={cn(
        "grid w-full items-center border-0 pr-3 text-left font-[inherit] text-[color:inherit] transition-colors duration-100 hover:bg-[var(--sel)]/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]",
      )}
    >
      <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: 24 + depth * 28 }}>
        {hasChildren ? (
          // Decorative click target only — not a focusable control of its own.
          // Collapse/expand is reachable via Left/Right on the row button.
          <span
            aria-hidden="true"
            onClick={(event) => {
              event.stopPropagation();
              onToggleCollapse();
            }}
            className="flex h-3 w-3 shrink-0 items-center justify-center"
          >
            <ChevronRight
              className={cn("h-3 w-3 transition-transform", !isCollapsed && "rotate-90")}
              style={{ color: "var(--muted)" }}
            />
          </span>
        ) : (
          <span className="w-3 shrink-0" />
        )}

        <SpanKindIcon kind={kind} isError={isError} size={24} />

        <span className="min-w-0 truncate text-[13.5px] font-medium" title={name}>
          {name}
        </span>
        {secondaryText ? (
          <span className="min-w-0 shrink truncate text-[12px]" style={{ color: "var(--muted)" }} title={secondaryText}>
            {secondaryText}
          </span>
        ) : null}
        {isError ? (
          <span className="sr-only">error</span>
        ) : null}
      </div>

      <TimelineBar leftPct={leftPct} widthPct={widthPct} color={style ?? "var(--muted)"} muted={barMuted} label={barTooltip} />

      <span
        className="text-right font-mono text-[12px]"
        style={{ color: "var(--muted)" }}
      >
        {durationText}
      </span>
    </button>
  );
});
