"use client";

import { useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import { docs } from "@/lib/mock-dashboard-data";

export default function DocsPage() {
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    return docs.filter((doc) => {
      const needle = query.toLowerCase();

      return (
        needle.length === 0 ||
        doc.title.toLowerCase().includes(needle) ||
        doc.category.toLowerCase().includes(needle) ||
        doc.description.toLowerCase().includes(needle)
      );
    });
  }, [query]);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
        <h1 className="text-xl font-semibold text-gray-900">Docs</h1>
        <p className="mt-1 text-sm text-gray-600">
          Guides and references for your team workflow.
        </p>
        <Input
          className="mt-4"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search docs"
        />
      </section>

      <section className="grid gap-3">
        {rows.map((doc) => (
          <article
            key={doc.id}
            className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              {doc.category}
            </p>
            <h2 className="mt-2 text-base font-semibold text-gray-900">{doc.title}</h2>
            <p className="mt-1 text-sm text-gray-600">{doc.description}</p>
            <p className="mt-2 text-xs text-gray-500">{doc.readTime}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
