"use client";

import { useEffect, useState } from "react";
import {
  createAnnotationQueue,
  fetchAnnotationQueues,
  type AnnotationQueue,
} from "@/lib/api/annotation-queues";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type AnnotationQueuesPanelProps = {
  projectId: string;
};

export function AnnotationQueuesPanel({ projectId }: AnnotationQueuesPanelProps) {
  const [queues, setQueues] = useState<AnnotationQueue[]>([]);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchAnnotationQueues(projectId)
      .then((rows) => {
        if (!cancelled) setQueues(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load queues");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function handleCreateQueue() {
    if (!name.trim()) return;
    setError(null);
    try {
      const queue = await createAnnotationQueue({
        projectId,
        name: name.trim(),
      });
      setQueues((current) => [queue, ...current]);
      setName("");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to create queue");
    }
  }

  return (
    <section className="rounded-[22px] border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-violet-500">
            Review Queues
          </p>
          <h2 className="mt-1 text-lg font-semibold text-gray-900">Annotation queues</h2>
          <p className="mt-1 text-sm text-gray-600">
            Assign traces for human review and track pending vs reviewed items.
          </p>
        </div>
        <div className="flex gap-2">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Queue name"
            className="h-10 rounded-xl border-gray-200 bg-white"
          />
          <Button
            type="button"
            className="h-10 rounded-xl bg-violet-600 px-4 hover:bg-violet-700"
            onClick={() => void handleCreateQueue()}
          >
            Create queue
          </Button>
        </div>
      </div>

      {error ? <p className="mt-3 text-sm text-rose-600">{error}</p> : null}

      <div className="mt-4 space-y-3">
        {loading ? (
          <p className="text-sm text-gray-500">Loading queues…</p>
        ) : queues.length === 0 ? (
          <p className="text-sm text-gray-500">No review queues yet.</p>
        ) : (
          queues.map((queue) => {
            const pending = queue.items.filter((item) => item.status === "pending").length;
            const reviewed = queue.items.filter((item) => item.status === "reviewed").length;
            return (
              <div
                key={queue.id}
                className="rounded-xl border border-gray-100 bg-[#fbfbfd] px-4 py-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900">{queue.name}</p>
                    <p className="text-xs text-gray-500">
                      {pending} pending · {reviewed} reviewed
                    </p>
                  </div>
                  <p className="text-xs text-gray-400">
                    {new Date(queue.updatedAt).toLocaleString()}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
