"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Braces,
  Home,
  Sparkles,
  Type,
  Hash,
  Brackets,
  Box,
} from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { cn } from "@/lib/utils";
import {
  draggableVariableProps,
  formatPipelineVariable,
  type PipelineVariableOption,
  type PipelineVariableType,
} from "./pipeline-variables";

export type { PipelineVariableOption, PipelineVariableType };

function typeLabel(type: PipelineVariableType) {
  if (type === "str") return "Text";
  if (type === "float") return "Number";
  if (type === "bool") return "Bool";
  if (type === "list") return "List";
  if (type === "object") return "Object";
  return "Value";
}

function TypeGlyph({ type }: { type: PipelineVariableType }) {
  const Icon =
    type === "float" || type === "bool"
      ? Hash
      : type === "list"
        ? Brackets
        : type === "object"
          ? Box
          : Type;
  return (
    <span className="inline-flex h-5 w-5 items-center justify-center rounded border border-gray-200 bg-white text-gray-500">
      <Icon className="h-3 w-3" />
    </span>
  );
}

function GroupIcon({
  kind,
}: {
  kind: PipelineVariableOption["groupKind"];
}) {
  const Icon: ComponentType<{ className?: string }> =
    kind === "upstream" ? Home : Sparkles;
  return (
    <span
      className={cn(
        "inline-flex h-5 w-5 items-center justify-center rounded",
        kind === "upstream"
          ? "bg-sky-50 text-sky-700"
          : "bg-emerald-50 text-emerald-700",
      )}
    >
      <Icon className="h-3 w-3" />
    </span>
  );
}

type VariableInsertMenuProps = {
  variables: PipelineVariableOption[];
  mode?: "template" | "path";
  onInsert: (token: string) => void;
  disabled?: boolean;
};

export function VariableInsertMenu({
  variables,
  mode = "template",
  onInsert,
  disabled,
}: VariableInsertMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return variables;
    return variables.filter(
      (variable) =>
        variable.label.toLowerCase().includes(needle) ||
        variable.path.toLowerCase().includes(needle) ||
        variable.group.toLowerCase().includes(needle),
    );
  }, [query, variables]);

  const groups = useMemo(() => {
    const map = new Map<
      string,
      { kind: PipelineVariableOption["groupKind"]; items: PipelineVariableOption[] }
    >();
    for (const variable of filtered) {
      const current = map.get(variable.group) ?? {
        kind: variable.groupKind,
        items: [],
      };
      current.items.push(variable);
      map.set(variable.group, current);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled || variables.length === 0}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[12px] font-medium",
          open
            ? "border-violet-300 bg-violet-50 text-violet-800"
            : "border-gray-200 bg-white text-gray-600 hover:border-gray-300 hover:text-gray-900",
          (disabled || variables.length === 0) && "cursor-not-allowed opacity-50",
        )}
        title="Add variable"
      >
        <Braces className="h-3.5 w-3.5" />
        Add variable
      </button>
      {open ? (
        <div className="absolute right-0 top-9 z-50 w-[280px] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl">
          <div className="border-b border-gray-200 p-2">
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search variables..."
              className="h-9 w-full rounded-md border border-blue-400 px-3 text-[13px] text-gray-900 outline-none ring-2 ring-blue-100"
            />
          </div>
          <div className="max-h-72 overflow-y-auto py-1">
            {groups.length === 0 ? (
              <p className="px-3 py-6 text-center text-[12px] text-gray-500">
                No variables match.
              </p>
            ) : (
              groups.map(([group, bucket]) => (
                <div key={group} className="py-1">
                  <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                    <GroupIcon kind={bucket.kind} />
                    {group}
                  </div>
                  {bucket.items.map((variable) => {
                    const token =
                      mode === "path"
                        ? variable.path
                        : formatPipelineVariable(variable.path);
                    return (
                      <button
                        key={variable.path}
                        type="button"
                        {...draggableVariableProps(variable.path)}
                        onClick={() => {
                          onInsert(token);
                          setOpen(false);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-gray-50"
                      >
                        <TypeGlyph type={variable.type} />
                        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-gray-900">
                          {variable.label}
                        </span>
                        <span className="shrink-0 text-[11px] text-gray-400">
                          {typeLabel(variable.type)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type VariableFieldProps = {
  label: ReactNode;
  variables: PipelineVariableOption[];
  mode?: "template" | "path";
  onInsert: (token: string) => void;
  children: ReactNode;
  hint?: string;
};

export function VariableField({
  label,
  variables,
  mode = "template",
  onInsert,
  children,
  hint,
}: VariableFieldProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-gray-700">{label}</span>
        <VariableInsertMenu
          variables={variables}
          mode={mode}
          onInsert={onInsert}
        />
      </div>
      {children}
      {hint ? (
        <span className="block text-xs leading-5 text-gray-500">{hint}</span>
      ) : null}
    </div>
  );
}
