"use client";

import {
  FormEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Check, ChevronRight, PencilLine, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { useAnnotations } from "@/lib/hooks/use-annotations";
import { cn } from "@/lib/utils";
import {
  AnnotationDefinition,
  RuntimeAnnotation,
  RuntimeAnnotationType,
} from "@/types/annotations";

type AnnotationPanelProps = {
  traceId: string;
  spanId?: string | null;
  title?: string;
};

type FormState = {
  key: string;
  type: RuntimeAnnotationType;
  value: string;
  confidence: string;
  tags: string;
};

const EMPTY_FORM: FormState = {
  key: "correctness",
  type: "categorical",
  value: "correct",
  confidence: "",
  tags: "",
};

function formatTimestamp(value: string) {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? value : new Date(timestamp).toLocaleString();
}

function normalizeTags(value: string) {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function getDefaultValue(key: string, definition: AnnotationDefinition | undefined) {
  if (!definition) return "";
  if (definition.type === "categorical") return definition.labels[0] ?? "";
  if (definition.type === "continuous") return String(definition.range[0]);
  return "";
}

function valueToInput(annotation: RuntimeAnnotation) {
  return typeof annotation.value === "number" ? String(annotation.value) : annotation.value;
}

function buildFormFromAnnotation(annotation: RuntimeAnnotation): FormState {
  return {
    key: annotation.key,
    type: annotation.type,
    value: valueToInput(annotation),
    confidence:
      typeof annotation.metadata?.confidence === "number"
        ? String(annotation.metadata.confidence)
        : "",
    tags: annotation.metadata?.tags?.join(", ") ?? "",
  };
}

function AnnotationSection({
  title,
  count,
  defaultOpen = true,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 text-left hover:bg-gray-50"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2">
          <ChevronRight className={cn("h-4 w-4 text-gray-400 transition-transform", open ? "rotate-90" : "")} />
          <span className="text-sm font-semibold text-gray-900">{title}</span>
          {typeof count === "number" ? (
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">{count}</span>
          ) : null}
        </span>
      </button>
      {open ? <div className="p-3">{children}</div> : null}
    </section>
  );
}

export function AnnotationPanel({ traceId, spanId, title = "Annotations" }: AnnotationPanelProps) {
  const { failOperation, finishOperation, startOperation } =
    useProgressJobs();
  const loadingOperationRef = useRef<string | null>(null);
  const [activeTab, setActiveTab] = useState<"metrics" | "params" | "annotations">("annotations");
  const [typeFilter, setTypeFilter] = useState<RuntimeAnnotationType | "all">("all");
  const [keyFilter, setKeyFilter] = useState("");
  const [editing, setEditing] = useState<RuntimeAnnotation | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const {
    annotations,
    config,
    loading,
    error,
    create,
    update,
    remove,
  } = useAnnotations({
    traceId,
    spanId: spanId ?? undefined,
    type: typeFilter === "all" ? undefined : typeFilter,
    key: keyFilter.trim() || undefined,
  });

  useEffect(() => {
    if (loading && !loadingOperationRef.current) {
      loadingOperationRef.current = startOperation({
        title: "Loading annotations",
        label: "Annotations",
      });
      return;
    }

    if (!loading && loadingOperationRef.current) {
      if (error) {
        failOperation(
          loadingOperationRef.current,
          "Annotations could not be loaded.",
        );
      } else {
        finishOperation(loadingOperationRef.current);
      }
      loadingOperationRef.current = null;
    }
  }, [
    error,
    failOperation,
    finishOperation,
    loading,
    startOperation,
  ]);

  const definitions = useMemo(() => config?.annotation_types ?? {}, [config]);
  const definitionEntries = useMemo(() => Object.entries(definitions), [definitions]);
  const activeDefinition = definitions[form.key];

  function updateKey(nextKey: string) {
    const definition = definitions[nextKey];
    setForm((current) => ({
      ...current,
      key: nextKey,
      type: definition?.type ?? current.type,
      value: getDefaultValue(nextKey, definition),
    }));
  }

  function startEdit(annotation: RuntimeAnnotation) {
    setEditing(annotation);
    setForm(buildFormFromAnnotation(annotation));
  }

  function resetForm() {
    const first = definitionEntries[0];
    setEditing(null);
    setForm(
      first
        ? {
            ...EMPTY_FORM,
            key: first[0],
            type: first[1].type,
            value: getDefaultValue(first[0], first[1]),
          }
        : EMPTY_FORM,
    );
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = form.type === "continuous" ? Number(form.value) : form.value.trim();
    const confidence = form.confidence.trim() ? Number(form.confidence) : undefined;

    setSaving(true);
    try {
      const payload = {
        span_id: spanId ?? undefined,
        type: form.type,
        key: form.key.trim(),
        value,
        metadata: {
          source: "human" as const,
          confidence,
          tags: normalizeTags(form.tags),
        },
      };

      if (editing) {
        await update(editing.id, payload);
      } else {
        await create({
          trace_id: traceId,
          ...payload,
        });
      }
      resetForm();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="bg-white">
      <div className="flex gap-5 border-b border-gray-200/60 px-3">
        {(["metrics", "params", "annotations"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={cn(
              "border-b-2 px-0 py-3 text-[13px] font-medium capitalize",
              activeTab === tab
                ? "border-[#534AB7] text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-900",
            )}
          >
            {tab}
          </button>
        ))}
      </div>

      {activeTab !== "annotations" ? (
        <div className="px-4 py-10 text-center text-[13px] text-gray-500">
          No {activeTab} available for this selection.
        </div>
      ) : (
      <div className="p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value as RuntimeAnnotationType | "all")}
            className="h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700"
          >
            <option value="all">All types</option>
            <option value="categorical">Categorical</option>
            <option value="continuous">Continuous</option>
            <option value="freeform">Freeform</option>
          </select>
          <Input
            value={keyFilter}
            onChange={(event) => setKeyFilter(event.target.value)}
            placeholder="Filter key"
            className="h-10 w-36 rounded-xl border-gray-200"
          />
        </div>
      </div>

      <div className="mt-4 space-y-3">
        <AnnotationSection title={editing ? "Edit annotation" : "Create annotation"}>
          <form onSubmit={handleSubmit} className="grid gap-3">
            <div className="grid gap-3 md:grid-cols-[1fr_1fr]">
              <label className="grid gap-1 text-xs font-medium text-gray-500">
                Key
                <select
                  value={form.key}
                  onChange={(event) => updateKey(event.target.value)}
                  className="h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm font-normal normal-case tracking-normal text-gray-900"
                >
                  {definitionEntries.map(([key]) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1 text-xs font-medium text-gray-500">
                Value
                {activeDefinition?.type === "categorical" ? (
                  <select
                    value={form.value}
                    onChange={(event) => setForm((current) => ({ ...current, value: event.target.value }))}
                    className="h-10 rounded-xl border border-gray-200 bg-white px-3 text-sm font-normal normal-case tracking-normal text-gray-900"
                  >
                    {activeDefinition.labels.map((label) => (
                      <option key={label} value={label}>
                        {label}
                      </option>
                    ))}
                  </select>
                ) : activeDefinition?.type === "continuous" ? (
                  <Input
                    type="number"
                    min={activeDefinition.range[0]}
                    max={activeDefinition.range[1]}
                    step="0.01"
                    value={form.value}
                    onChange={(event) => setForm((current) => ({ ...current, value: event.target.value }))}
                    className="h-10 rounded-xl border-gray-200 bg-white"
                  />
                ) : (
                  <textarea
                    value={form.value}
                    onChange={(event) => setForm((current) => ({ ...current, value: event.target.value }))}
                    rows={3}
                    className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-normal normal-case tracking-normal text-gray-900 outline-none focus:border-gray-300"
                  />
                )}
              </label>
            </div>

            <div className="grid gap-3 md:grid-cols-[140px_1fr_auto] md:items-end">
              <Input
                value={form.confidence}
                onChange={(event) => setForm((current) => ({ ...current, confidence: event.target.value }))}
                placeholder="0-1 confidence"
                className="h-10 rounded-xl border-gray-200 bg-white"
              />
              <Input
                value={form.tags}
                onChange={(event) => setForm((current) => ({ ...current, tags: event.target.value }))}
                placeholder="edge-case, failure, production"
                className="h-10 rounded-xl border-gray-200 bg-white"
              />
              <div className="flex gap-2">
                {editing ? (
                  <Button type="button" variant="outline" className="h-10 rounded-xl" onClick={resetForm}>
                    Cancel
                  </Button>
                ) : null}
                <Button type="submit" disabled={saving} variant="outline" className="h-10 rounded-xl border-[#534AB7] px-4 text-[#534AB7] hover:bg-[#534AB7]/5 hover:text-[#463E9F]">
                  {editing ? <Check className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
                  {editing ? "Save" : "Add"}
                </Button>
              </div>
            </div>
          </form>
        </AnnotationSection>

        <AnnotationSection title="Existing annotations" count={annotations.length}>
          <div className="space-y-2">
            {loading ? (
              <div className="h-20" aria-busy="true" />
            ) : error ? (
              <div className="rounded-2xl border border-red-100 bg-red-50 px-4 py-5 text-sm text-red-700">{error}</div>
            ) : annotations.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-gray-500">
                No annotations yet
              </div>
            ) : (
              annotations.map((annotation) => (
                <article key={annotation.id} className="rounded-2xl border border-gray-200 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-gray-900">{annotation.key}</span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-1 text-xs font-semibold",
                        annotation.type === "categorical"
                          ? "bg-blue-100 text-blue-700"
                          : annotation.type === "continuous"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-slate-100 text-slate-700",
                      )}
                    >
                      {annotation.type}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-gray-700">{String(annotation.value)}</p>
                  <p className="mt-2 text-xs text-gray-500">
                    {annotation.created_by} • {formatTimestamp(annotation.updated_at ?? annotation.created_at)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(annotation)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 text-gray-600 hover:bg-gray-50"
                    aria-label={`Edit ${annotation.key}`}
                  >
                    <PencilLine className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(annotation.id)}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 text-gray-600 hover:bg-red-50 hover:text-red-700"
                    aria-label={`Delete ${annotation.key}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
                </article>
              ))
            )}
          </div>
        </AnnotationSection>
      </div>
      </div>
      )}
    </section>
  );
}
