"use client";

import { useMemo, useState } from "react";

import { promptLibrary } from "@/lib/mock-dashboard-data";

export default function PromptsPage() {
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<"all" | "favorites">("all");

  const rows = useMemo(() => {
    return promptLibrary
      .map((item) => ({ ...item, favorite: favorites[item.id] ?? item.favorite }))
      .filter((item) => filter === "all" || item.favorite);
  }, [favorites, filter]);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold text-gray-900">Prompts</h1>
            <p className="mt-1 text-sm text-gray-600">
              Version and organize prompt templates used across projects.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setFilter("all")}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                filter === "all"
                  ? "bg-gray-900 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilter("favorites")}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                filter === "favorites"
                  ? "bg-gray-900 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              Favorites
            </button>
          </div>
        </div>
      </section>

      <section className="grid gap-3">
        {rows.map((item) => (
          <article
            key={item.id}
            className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-900">{item.name}</h2>
                <p className="mt-1 text-sm text-gray-600">
                  {item.category} • {item.version} • updated {item.updatedAt}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setFavorites((current) => ({
                    ...current,
                    [item.id]: !(current[item.id] ?? item.favorite),
                  }))
                }
                className="rounded-md border border-gray-300 px-3 py-1 text-sm text-gray-700 hover:bg-gray-50"
              >
                {(favorites[item.id] ?? item.favorite) ? "Unfavorite" : "Favorite"}
              </button>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
