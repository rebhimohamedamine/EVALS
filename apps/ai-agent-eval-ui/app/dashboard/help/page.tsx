"use client";

import { useState } from "react";

import { helpTopics } from "@/lib/mock-dashboard-data";

export default function HelpPage() {
  const [openId, setOpenId] = useState<string | null>(helpTopics[0]?.id ?? null);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
        <h1 className="text-xl font-semibold text-gray-900">Help</h1>
        <p className="mt-1 text-sm text-gray-600">
          Common questions and practical answers for setup and operations.
        </p>
      </section>

      <section className="space-y-3">
        {helpTopics.map((topic) => {
          const open = topic.id === openId;

          return (
            <article
              key={topic.id}
              className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
            >
              <button
                type="button"
                onClick={() => setOpenId(open ? null : topic.id)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <span className="font-medium text-gray-900">{topic.question}</span>
                <span className="text-sm text-gray-500">{open ? "Hide" : "Show"}</span>
              </button>
              {open ? <p className="mt-3 text-sm text-gray-600">{topic.answer}</p> : null}
            </article>
          );
        })}
      </section>
    </div>
  );
}
