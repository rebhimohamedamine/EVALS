"use client";

import type { ComponentType, DragEvent, MouseEvent } from "react";
import { GripVertical, LoaderCircle, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import type { EvalPipelineNodeType } from "@/types/nocode-pipeline";

import {
  getNodePortFields,
  getWorkflowNodeHeight,
  portTypeLabel,
  WORKFLOW_NODE_WIDTH,
} from "./pipeline-node-ports";

type PipelineWorkflowNodeProps = {
  id: string;
  label: string;
  type: string;
  config?: Record<string, unknown>;
  x: number;
  y: number;
  selected: boolean;
  accent: string;
  iconBackground: string;
  Icon: ComponentType<{ className?: string }>;
  displayStatus?: "running" | "success" | "error" | "skipped";
  connectionActive: boolean;
  activeOutputPortId: string | null;
  hoveredInputPortId: string | null;
  onSelect: () => void;
  onDelete: () => void;
  onDragExistingStart: (event: DragEvent) => void;
  onConnectOutputPointerDown: (event: MouseEvent, portId: string) => void;
  onConnectInputPointerEnter: (portId: string) => void;
  onConnectInputPointerLeave: (portId: string) => void;
  onNodeDrop: (event: DragEvent) => void;
};

function PortRow({
  field,
  side,
  active,
  highlight,
  pill,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  onDrop,
  onDragOver,
}: {
  field: { id: string; label: string; type: "str" | "object" | "list" | "bool" | "float" };
  side: "input" | "output";
  active: boolean;
  highlight: boolean;
  pill?: boolean;
  onPointerDown?: (event: MouseEvent) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onDrop?: (event: DragEvent) => void;
  onDragOver?: (event: DragEvent) => void;
}) {
  const typeName =
    field.type === "str"
      ? "str"
      : field.type === "float"
        ? "float"
        : field.type === "bool"
          ? "bool"
          : field.type === "list"
            ? "list"
            : "object";

  return (
    <div className="relative flex h-7 items-center gap-2 px-2">
      {side === "input" ? (
        <button
          type="button"
          aria-label={`Connect to ${field.label}`}
          onDragOver={onDragOver}
          onDrop={onDrop}
          onMouseEnter={onPointerEnter}
          onMouseLeave={onPointerLeave}
          className={cn(
            "absolute left-[-5px] top-1/2 z-10 h-3 w-3 -translate-y-1/2 rounded-full border-2 bg-white transition",
            highlight
              ? "scale-125 border-[#378ADD] bg-[#378ADD]"
              : active
                ? "border-[#378ADD] bg-[#378ADD]/30"
                : "border-gray-300 hover:border-[#378ADD] hover:bg-[#378ADD]/20",
          )}
        />
      ) : null}
      {pill ? (
        <div className="flex min-w-0 flex-1 items-center truncate rounded-md bg-gray-100 px-2 py-1 font-mono text-[11px] leading-none text-gray-700">
          <span className="truncate">{field.label}</span>
          <span className="mx-1 shrink-0 text-gray-400">:</span>
          <span className="shrink-0 italic text-[#378ADD]">{typeName}</span>
        </div>
      ) : (
        <>
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-gray-100 px-1 text-[9px] font-semibold text-gray-500">
            {portTypeLabel(field.type)}
          </span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-gray-700">
            {field.label}
          </span>
        </>
      )}
      {side === "output" ? (
        <button
          type="button"
          aria-label={`Connect from ${field.label}`}
          onMouseDown={onPointerDown}
          className={cn(
            "absolute right-[-5px] top-1/2 z-10 h-3 w-3 -translate-y-1/2 cursor-crosshair rounded-full border-2 bg-white transition",
            active
              ? "scale-125 border-[#378ADD] bg-[#378ADD]"
              : "border-gray-300 hover:border-[#378ADD] hover:bg-[#378ADD]/20",
          )}
        />
      ) : null}
    </div>
  );
}

export function PipelineWorkflowNode({
  label,
  type,
  config,
  x,
  y,
  selected,
  accent,
  iconBackground,
  Icon,
  displayStatus,
  connectionActive,
  activeOutputPortId,
  hoveredInputPortId,
  onSelect,
  onDelete,
  onDragExistingStart,
  onConnectOutputPointerDown,
  onConnectInputPointerEnter,
  onConnectInputPointerLeave,
  onNodeDrop,
}: PipelineWorkflowNodeProps) {
  const nodeType = type as EvalPipelineNodeType;
  const { inputs, outputs } = getNodePortFields(nodeType, config);
  const height = getWorkflowNodeHeight(nodeType, config);
  const isEntry = type === "entry";
  const outputSectionLabel = isEntry ? "Inputs" : "Outputs";

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={onDragExistingStart}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("application/qwery-node")) {
          event.preventDefault();
        }
      }}
      onDrop={onNodeDrop}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSelect();
      }}
      className={cn(
        "group absolute overflow-visible rounded-lg border bg-white text-gray-900 shadow-sm transition",
        displayStatus === "running" && "ring-2 ring-[#378ADD]/25",
        displayStatus === "success" && "border-emerald-400",
        displayStatus === "error" && "border-red-400",
        displayStatus === "skipped" && "opacity-75",
        selected
          ? "border-[#378ADD] ring-2 ring-[#378ADD]/20"
          : "border-gray-200 hover:border-gray-300",
      )}
      style={{ left: x, top: y, width: WORKFLOW_NODE_WIDTH, minHeight: height }}
    >
      <div className="flex items-center gap-2.5 border-b border-gray-100 px-3 py-2.5">
        <span
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
          style={{ backgroundColor: iconBackground, color: accent }}
        >
          {displayStatus === "running" ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <Icon className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-gray-950">{label}</p>
          <p className="truncate text-[11px] text-gray-500">
            {type === "entry" ? "entry point" : type.replaceAll("_", " ")}
          </p>
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          className={cn(
            "rounded p-1 text-gray-400 transition hover:bg-red-50 hover:text-red-600",
            selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
          aria-label={`Delete ${label}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {outputs.length > 0 ? (
        <div className="px-1 pb-1 pt-0.5">
          <p className="px-2 py-1 text-[12px] font-bold text-gray-950">
            {outputSectionLabel}
          </p>
          {outputs.map((field) => (
            <PortRow
              key={field.id}
              field={field}
              side="output"
              active={activeOutputPortId === field.id}
              highlight={false}
              pill={isEntry}
              onPointerDown={(event) => {
                event.stopPropagation();
                onConnectOutputPointerDown(event, field.id);
              }}
            />
          ))}
        </div>
      ) : null}

      {inputs.length > 0 ? (
        <div className="border-t border-gray-100 px-1 pb-2 pt-0.5">
          <p className="px-2 py-1 text-[12px] font-bold text-gray-950">
            Inputs
          </p>
          {inputs.map((field) => (
            <PortRow
              key={field.id}
              field={field}
              side="input"
              active={connectionActive}
              highlight={hoveredInputPortId === field.id}
              onPointerEnter={() => onConnectInputPointerEnter(field.id)}
              onPointerLeave={() => onConnectInputPointerLeave(field.id)}
              onDragOver={(event) => event.preventDefault()}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function PipelineComponentPaletteItem({
  label,
  accent,
  iconBackground,
  Icon,
  onDragStart,
  onClick,
}: {
  label: string;
  accent: string;
  iconBackground: string;
  Icon: ComponentType<{ className?: string }>;
  onDragStart: (event: DragEvent) => void;
  onClick: () => void;
}) {
  return (
    <button
      draggable
      type="button"
      onDragStart={onDragStart}
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg border border-transparent px-2 py-2.5 text-left transition hover:border-gray-200 hover:bg-gray-50"
    >
      <span
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
        style={{ backgroundColor: iconBackground, color: accent }}
      >
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-gray-800">
        {label}
      </span>
      <GripVertical className="h-4 w-4 shrink-0 text-gray-300" />
    </button>
  );
}
