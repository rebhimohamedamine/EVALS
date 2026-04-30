"use client";

import { useEffect, useState } from "react";
import {
  MessageSquareText,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { AnnotationFieldSchema, AnnotationFieldType } from "@/types/annotations";

type AnnotationFieldModalProps = {
  open: boolean;
  field: AnnotationFieldSchema | null;
  onClose: () => void;
  onSave: (field: AnnotationFieldSchema) => void;
  onDelete: (fieldId: string) => void;
};

type AnnotationFormState = {
  name: string;
  type: AnnotationFieldType;
  numericRangeLabel: string;
  categoriesText: string;
};

const TYPE_OPTIONS: Array<{
  id: AnnotationFieldType;
  label: string;
}> = [
  {
    id: "thumbs",
    label: "Thumbs Up & Down",
  },
  {
    id: "stars",
    label: "Star Rating",
  },
  {
    id: "numeric",
    label: "Numeric Score",
  },
  {
    id: "categories",
    label: "Categories",
  },
  {
    id: "text",
    label: "Text",
  },
];

function buildInitialState(field: AnnotationFieldSchema | null): AnnotationFormState {
  return {
    name: field?.name ?? "",
    type: field?.type ?? "thumbs",
    numericRangeLabel: field?.numericRangeLabel ?? "A number out of 10",
    categoriesText: field?.categories?.join(", ") ?? "",
  };
}

function normalizeCategories(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function AnnotationFieldModal({
  open,
  field,
  onClose,
  onSave,
  onDelete,
}: AnnotationFieldModalProps) {
  const [form, setForm] = useState<AnnotationFormState>(() => buildInitialState(field));
  const [thumbPreview, setThumbPreview] = useState<"up" | "down" | null>("up");
  const [starPreview, setStarPreview] = useState(4);

  useEffect(() => {
    if (open) {
      setForm(buildInitialState(field));
      setThumbPreview("up");
      setStarPreview(4);
    }
  }, [field, open]);

  const isValid = form.name.trim().length > 0 && (form.type !== "categories" || normalizeCategories(form.categoriesText).length > 0);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/35 p-4 backdrop-blur-[2px]">
      <div className="mx-auto my-2 w-full max-w-3xl overflow-hidden rounded-[24px] border border-violet-100 bg-white shadow-[0_24px_64px_rgba(15,23,42,0.18)]">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-200 bg-white px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-500">Annotation Configuration</p>
            <h2 className="mt-1 text-xl font-semibold text-gray-900">Edit Annotation Field</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 transition hover:bg-gray-50 hover:text-gray-900"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <section className="space-y-2">
            <section className="space-y-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Field Name</p>
                <label className="mt-2 block text-sm font-medium text-gray-900">Name *</label>
              </div>
              <Input
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                placeholder="review"
                className="h-11 rounded-2xl border-gray-200 px-4"
              />
            </section>

            <section className="space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Annotation Type *</p>
              </div>

              <div className="overflow-hidden rounded-[22px] border border-gray-200 bg-white">
                {TYPE_OPTIONS.map((option) => {
                  const selected = form.type === option.id;

                  return (
                    <div
                      key={option.id}
                      className={cn(
                        "flex flex-col gap-3 border-b border-gray-200 px-4 py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between",
                        selected
                          ? "bg-violet-50/70"
                          : "bg-white",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setForm((current) => ({ ...current, type: option.id }))}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span
                          className={cn(
                            "h-5 w-5 rounded-full border transition",
                            selected
                              ? "border-violet-500 bg-violet-500 ring-4 ring-violet-100"
                              : "border-gray-300 bg-white",
                          )}
                        />
                        <span className="min-w-0">
                          <span className={cn("block text-sm", selected ? "font-semibold text-gray-900" : "text-gray-700")}>
                            {option.label}
                          </span>
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-2 sm:pl-4">
                        {option.id === "thumbs" ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setForm((current) => ({ ...current, type: option.id }));
                                setThumbPreview("up");
                              }}
                              className={cn(
                                "inline-flex h-9 w-9 items-center justify-center rounded-full transition",
                                selected && thumbPreview === "up"
                                  ? "bg-violet-100 text-violet-700"
                                  : "text-gray-300 hover:bg-gray-100 hover:text-gray-500",
                              )}
                              aria-label="Select thumbs up"
                            >
                              <ThumbsUp className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setForm((current) => ({ ...current, type: option.id }));
                                setThumbPreview("down");
                              }}
                              className={cn(
                                "inline-flex h-9 w-9 items-center justify-center rounded-full transition",
                                selected && thumbPreview === "down"
                                  ? "bg-violet-100 text-violet-700"
                                  : "text-gray-300 hover:bg-gray-100 hover:text-gray-500",
                              )}
                              aria-label="Select thumbs down"
                            >
                              <ThumbsDown className="h-4 w-4" />
                            </button>
                          </div>
                        ) : null}

                        {option.id === "stars" ? (
                          <div className="flex items-center gap-1">
                            {Array.from({ length: 5 }, (_, index) => {
                              const starValue = index + 1;

                              return (
                                <button
                                  key={starValue}
                                  type="button"
                                  onClick={() => {
                                    setForm((current) => ({ ...current, type: option.id }));
                                    setStarPreview(starValue);
                                  }}
                                  className="inline-flex h-8 w-8 items-center justify-center"
                                  aria-label={`Select ${starValue} stars`}
                                >
                                  <Star
                                    className={cn(
                                      "h-5 w-5",
                                      starValue <= starPreview && selected ? "fill-violet-400 text-violet-400" : "text-gray-300",
                                    )}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        ) : null}

                        {option.id === "numeric" ? (
                          <div className="flex items-center gap-2">
                            <span className="text-sm text-gray-500">A number out of</span>
                            <Input
                              value={form.numericRangeLabel.replace(/^A number out of\s*/i, "")}
                              onFocus={() => setForm((current) => ({ ...current, type: option.id }))}
                              onChange={(event) =>
                                setForm((current) => ({
                                  ...current,
                                  type: option.id,
                                  numericRangeLabel: `A number out of ${event.target.value.trim() || "10"}`,
                                }))
                              }
                              placeholder="10"
                              className="h-11 w-16 rounded-2xl border-gray-200 bg-white px-3 text-center"
                            />
                          </div>
                        ) : null}

                        {option.id === "categories" ? (
                          <Input
                            value={form.categoriesText}
                            onFocus={() => setForm((current) => ({ ...current, type: option.id }))}
                            onChange={(event) =>
                              setForm((current) => ({
                                ...current,
                                type: option.id,
                                categoriesText: event.target.value,
                              }))
                            }
                            placeholder="Enter a category"
                            className="h-10 w-full min-w-[180px] rounded-2xl border-gray-200 bg-white px-4 sm:w-[220px]"
                          />
                        ) : null}

                        {option.id === "text" ? (
                          <button
                            type="button"
                            onClick={() => setForm((current) => ({ ...current, type: option.id }))}
                            className={cn(
                              "inline-flex items-center rounded-2xl px-3 py-2 text-sm transition",
                              selected ? "bg-violet-100 text-violet-700" : "bg-gray-50 text-gray-500",
                            )}
                          >
                            <MessageSquareText className="mr-2 h-4 w-4" />
                            Text
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </section>
        </div>

        <div className="flex flex-col gap-3 border-t border-gray-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {field ? (
              <Button
                type="button"
                variant="outline"
                className="h-11 rounded-2xl border-gray-200 px-4 text-gray-700"
                onClick={() => onDelete(field.id)}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" className="h-11 rounded-2xl px-4" onClick={onClose}>
              Cancel
            </Button>
            <button
              type="button"
              disabled={!isValid}
              onClick={() => {
                const timestamp = new Date().toISOString();

                onSave({
                  id: field?.id ?? `annotation-${Date.now()}`,
                  name: form.name.trim(),
                  type: form.type,
                  criteria: "",
                  showRationale: false,
                  numericRangeLabel:
                    form.type === "numeric" ? form.numericRangeLabel.trim() || "A number out of 10" : undefined,
                  categories: form.type === "categories" ? normalizeCategories(form.categoriesText) : undefined,
                  appliesTo: field?.appliesTo ?? ["session", "trace", "span", "evaluation-run", "benchmark-case"],
                  createdAt: field?.createdAt ?? timestamp,
                  updatedAt: timestamp,
                });
              }}
              className={cn(
                "inline-flex h-11 items-center justify-center rounded-2xl px-5 text-sm font-medium transition",
                isValid
                  ? "bg-violet-600 text-white shadow-sm hover:bg-violet-700"
                  : "cursor-not-allowed bg-violet-200 text-white",
              )}
            >
              Save Changes
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
