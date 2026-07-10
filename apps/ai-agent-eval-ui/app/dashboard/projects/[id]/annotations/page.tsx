"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { PencilLine, Plus, Trash2 } from "lucide-react";

import { AnnotationFieldModal } from "@/components/annotations/AnnotationFieldModal";
import { AnnotationQueuesPanel } from "@/components/annotations/AnnotationQueuesPanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AnnotationFieldSchema } from "@/types/annotations";

const INITIAL_FIELDS: AnnotationFieldSchema[] = [];

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

export default function AnnotationsPage() {
  const params = useParams<{ id: string }>();
  const [query, setQuery] = useState("");
  const [fields, setFields] = useState<AnnotationFieldSchema[]>(INITIAL_FIELDS);
  const [editingField, setEditingField] = useState<AnnotationFieldSchema | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const rows = useMemo(() => {
    return fields
      .filter((item) => {
        const matchesQuery =
          query.trim().length === 0 ||
          item.name.toLowerCase().includes(query.toLowerCase());

        return matchesQuery;
      });
  }, [fields, query]);

  function openNewFieldModal() {
    setEditingField(null);
    setModalOpen(true);
  }

  function openEditFieldModal(field: AnnotationFieldSchema) {
    setEditingField(field);
    setModalOpen(true);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-500">Human Review</p>
          <h1 className="mt-2 text-2xl font-semibold text-gray-900">Annotation Fields</h1>
          <p className="mt-2 text-sm text-gray-600">
            Configure review fields for project <span className="font-medium text-gray-800">{params.id}</span>.
          </p>
        </div>

        {fields.length > 0 ? (
          <Button
            type="button"
            className="h-11 rounded-2xl bg-violet-600 px-5 hover:bg-violet-700"
            onClick={openNewFieldModal}
          >
            <Plus className="mr-2 h-4 w-4" />
            Add Annotation
          </Button>
        ) : null}
      </div>

      {fields.length === 0 ? (
        <section className="flex min-h-[420px] items-center justify-center rounded-[28px] border border-dashed border-gray-200 bg-white p-10 text-center shadow-sm">
          <div className="max-w-md">
            <h2 className="text-xl font-semibold text-gray-900">No annotation fields yet</h2>
            <p className="mt-3 text-sm leading-6 text-gray-500">
              Create your first annotation field to let reviewers score runs, traces, spans, or benchmark cases.
            </p>
            <Button
              type="button"
              className="mt-6 h-11 rounded-2xl bg-violet-600 px-6 hover:bg-violet-700"
              onClick={openNewFieldModal}
            >
              <Plus className="mr-2 h-4 w-4" />
              Add Annotation
            </Button>
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search annotation fields"
              className="h-11 rounded-2xl border-gray-200 bg-white"
            />
            <p className="text-sm text-gray-500">
              {rows.length} field{rows.length === 1 ? "" : "s"}
            </p>
          </div>

          <section className="overflow-hidden rounded-[22px] border border-gray-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-[#fbfbfd] text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  <tr>
                    <th className="border-b border-gray-200 px-5 py-4">Name</th>
                    <th className="border-b border-gray-200 px-5 py-4">Date Created</th>
                    <th className="border-b border-gray-200 px-5 py-4 text-right">Options</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length > 0 ? (
                    rows.map((item) => (
                      <tr key={item.id} className="border-b border-gray-100 last:border-0 hover:bg-[#fafafe]">
                        <td className="px-5 py-4 font-medium text-gray-900">{item.name}</td>
                        <td className="px-5 py-4 text-gray-600">{formatTimestamp(item.createdAt)}</td>
                        <td className="px-5 py-4">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEditFieldModal(item)}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 transition hover:bg-violet-50 hover:text-violet-700"
                              aria-label={`Edit ${item.name}`}
                            >
                              <PencilLine className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setFields((current) => current.filter((field) => field.id !== item.id))}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 transition hover:bg-rose-50 hover:text-rose-700"
                              aria-label={`Delete ${item.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="px-5 py-10 text-center text-sm text-gray-500">
                        No annotation fields match the current search.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </section>
      )}

      <AnnotationQueuesPanel projectId={params.id} />

      <AnnotationFieldModal
        open={modalOpen}
        field={editingField}
        onClose={() => {
          setModalOpen(false);
          setEditingField(null);
        }}
        onSave={(field) => {
          setFields((current) => {
            const existing = current.some((item) => item.id === field.id);
            return existing ? current.map((item) => (item.id === field.id ? field : item)) : [field, ...current];
          });
          setModalOpen(false);
          setEditingField(null);
        }}
        onDelete={(fieldId) => {
          setFields((current) => current.filter((item) => item.id !== fieldId));
          setModalOpen(false);
          setEditingField(null);
        }}
      />
    </div>
  );
}
