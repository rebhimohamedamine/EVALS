import type { DragEvent } from "react";

export const PIPELINE_VARIABLE_MIME = "application/x-evals-variable";

export type PipelineVariableType =
  | "str"
  | "float"
  | "bool"
  | "list"
  | "object"
  | "unknown";

export type PipelineVariableOption = {
  path: string;
  label: string;
  type: PipelineVariableType;
  group: string;
  groupKind: "inputs" | "upstream";
};

export function formatPipelineVariable(path: string) {
  return `{{${path}}}`;
}

export function inferVariableType(value: unknown): PipelineVariableType {
  if (typeof value === "string") return "str";
  if (typeof value === "number") return "float";
  if (typeof value === "boolean") return "bool";
  if (Array.isArray(value)) return "list";
  if (value && typeof value === "object") return "object";
  return "unknown";
}

export function collectVariableKeyPaths(
  value: unknown,
  prefix = "",
  limit = 40,
  depth = 0,
): string[] {
  if (limit <= 0 || depth > 4) return [];
  if (value === null || value === undefined) return [];
  if (typeof value !== "object") return [];

  if (Array.isArray(value)) {
    if (value.length === 0) return prefix ? [prefix] : [];
    const sample = value[0];
    if (sample && typeof sample === "object" && !Array.isArray(sample)) {
      return collectVariableKeyPaths(sample, prefix, limit, depth + 1);
    }
    return prefix ? [prefix] : [];
  }

  const paths: string[] = [];
  for (const [key, next] of Object.entries(value as Record<string, unknown>)) {
    if (paths.length >= limit) break;
    const path = prefix ? `${prefix}.${key}` : key;
    paths.push(path);
    if (next && typeof next === "object") {
      paths.push(
        ...collectVariableKeyPaths(next, path, limit - paths.length, depth + 1),
      );
    }
  }
  return paths.slice(0, limit);
}

function valueAtPath(source: unknown, path: string): unknown {
  if (!path) return source;
  return path.split(".").reduce<unknown>((value, segment) => {
    if (value === null || typeof value !== "object") return undefined;
    return (value as Record<string, unknown>)[segment];
  }, source);
}

export function variablePathsForInputField(input: {
  label: string;
  value: string;
  root?: string;
}): Array<{ path: string; label: string }> {
  const root = input.root ?? "input";
  const paths: Array<{ path: string; label: string }> = [
    { path: root, label: input.label || root },
  ];

  const trimmed = input.value.trim();
  if (!trimmed) return paths;

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    for (const keyPath of collectVariableKeyPaths(parsed)) {
      paths.push({
        path: `${root}.${keyPath}`,
        label: keyPath,
      });
    }
  } catch {
    // plain string / non-JSON — only the root chip
  }

  return paths;
}

export function buildInputVariableCatalog(
  fields: Array<{
    id: string;
    label: string;
    type?: string;
    value: string;
  }>,
): PipelineVariableOption[] {
  const options: PipelineVariableOption[] = [];
  const seen = new Set<string>();

  for (const field of fields) {
    const root = "input";
    let parsed: unknown;
    try {
      parsed = field.value.trim() ? JSON.parse(field.value) : undefined;
    } catch {
      parsed = field.value;
    }

    const push = (
      path: string,
      label: string,
      type: PipelineVariableType,
    ) => {
      if (seen.has(path)) return;
      seen.add(path);
      options.push({
        path,
        label,
        type,
        group: "Inputs",
        groupKind: "inputs",
      });
    };

    push(
      root,
      field.label || root,
      (field.type as PipelineVariableType | undefined) ??
        inferVariableType(parsed),
    );

    if (parsed && typeof parsed === "object") {
      for (const keyPath of collectVariableKeyPaths(parsed)) {
        const leaf = keyPath.includes(".")
          ? keyPath.slice(keyPath.lastIndexOf(".") + 1)
          : keyPath;
        push(
          `${root}.${keyPath}`,
          leaf,
          inferVariableType(valueAtPath(parsed, keyPath)),
        );
      }
    }
  }

  return options;
}

export function buildUpstreamVariableCatalog(
  sources: Array<{
    label: string;
    output?: unknown;
  }>,
): PipelineVariableOption[] {
  const options: PipelineVariableOption[] = [];
  const seen = new Set<string>();

  for (const source of sources) {
    if (source.output === undefined) continue;
    const group = source.label || "Upstream";
    const push = (
      path: string,
      label: string,
      type: PipelineVariableType,
    ) => {
      const key = `${group}:${path}`;
      if (seen.has(key)) return;
      seen.add(key);
      options.push({
        path,
        label,
        type,
        group,
        groupKind: "upstream",
      });
    };

    push("input", "input", inferVariableType(source.output));
    if (source.output && typeof source.output === "object") {
      for (const keyPath of collectVariableKeyPaths(source.output)) {
        const leaf = keyPath.includes(".")
          ? keyPath.slice(keyPath.lastIndexOf(".") + 1)
          : keyPath;
        push(
          `input.${keyPath}`,
          leaf,
          inferVariableType(valueAtPath(source.output, keyPath)),
        );
      }
    }
  }

  return options;
}

export function draggableVariableProps(path: string) {
  const token = formatPipelineVariable(path);
  return {
    draggable: true as const,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      event.dataTransfer.setData(PIPELINE_VARIABLE_MIME, path);
      event.dataTransfer.setData("text/plain", token);
      event.dataTransfer.effectAllowed = "copy";
    },
    title: `Drag ${token} into configuration`,
  };
}

export function readDroppedVariable(
  event: DragEvent<HTMLElement>,
  mode: "template" | "path" = "template",
): string {
  const path = event.dataTransfer.getData(PIPELINE_VARIABLE_MIME).trim();
  if (mode === "path") {
    if (path) return path;
    const plain = event.dataTransfer.getData("text/plain").trim();
    const match = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(plain);
    return match?.[1]?.trim() ?? plain;
  }
  if (path) return formatPipelineVariable(path);
  return event.dataTransfer.getData("text/plain").trim();
}

export function insertAtCaret(
  value: string,
  token: string,
  selectionStart?: number | null,
  selectionEnd?: number | null,
) {
  const start =
    typeof selectionStart === "number" ? selectionStart : value.length;
  const end = typeof selectionEnd === "number" ? selectionEnd : start;
  return {
    next: `${value.slice(0, start)}${token}${value.slice(end)}`,
    caret: start + token.length,
  };
}

export function variableDropProps(input: {
  value: string;
  onChange: (next: string) => void;
  mode?: "template" | "path";
}) {
  const mode = input.mode ?? "template";
  return {
    onDragOver: (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop: (event: DragEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      event.preventDefault();
      const token = readDroppedVariable(event, mode);
      if (!token) return;
      const target = event.currentTarget;
      const { next, caret } = insertAtCaret(
        input.value,
        token,
        target.selectionStart,
        target.selectionEnd,
      );
      input.onChange(next);
      requestAnimationFrame(() => {
        try {
          target.focus();
          target.setSelectionRange(caret, caret);
        } catch {
          // ignore unsupported selection ranges
        }
      });
    },
  };
}
