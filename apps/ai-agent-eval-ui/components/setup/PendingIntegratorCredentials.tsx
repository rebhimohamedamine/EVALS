"use client";

import { useEffect, useState } from "react";

import { IntegratorCredentialsReveal } from "@/components/setup/IntegratorCredentialsReveal";
import {
  clearFreshCredentials,
  peekFreshCredentials,
  type FreshCredentials,
} from "@/lib/setup/fresh-credentials";

const SOURCE_COPY: Record<
  FreshCredentials["source"],
  { title: string; description: string }
> = {
  bootstrap: {
    title: "Your bootstrap API key",
    description:
      "Minted when you created the site admin. Copy it into EVAL_API_KEY now — it will not be shown again.",
  },
  "project-create": {
    title: "Project API key ready",
    description:
      "A key was minted for this project. Copy the .env block into your agent before you leave this page.",
  },
  "api-key-mint": {
    title: "New API key",
    description:
      "Copy this secret now. After you dismiss this card you will not be able to view it again.",
  },
};

export function PendingIntegratorCredentials() {
  const [pending, setPending] = useState<FreshCredentials | null>(null);

  useEffect(() => {
    // sessionStorage is only available after mount; justified one-shot read.
    setPending(peekFreshCredentials());
  }, []);

  if (!pending) return null;

  const copy = SOURCE_COPY[pending.source];

  return (
    <div className="border-b border-amber-200 bg-amber-50/80 px-4 py-3 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <IntegratorCredentialsReveal
          apiKey={pending.apiKey}
          projectId={pending.projectId}
          title={copy.title}
          description={copy.description}
          dismissLabel="Dismiss"
          onDismiss={() => {
            clearFreshCredentials();
            setPending(null);
          }}
        />
      </div>
    </div>
  );
}
