"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";

import { IntegratorCredentialsReveal } from "@/components/setup/IntegratorCredentialsReveal";
import { Button } from "@/components/ui/button";
import { AuthApiError, createApiKey } from "@/lib/api/auth";

type SetupAccessTokenCardProps = {
  projectId: string;
  apiKey: string | null;
  onMinted: (secret: string) => void;
};

export function SetupAccessTokenCard({ projectId, apiKey, onMinted }: SetupAccessTokenCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);

  async function handleMint() {
    setBusy(true);
    setError(null);
    try {
      const created = await createApiKey(`Setup · ${projectId}`, { projectId });
      setRevealed(created.secret);
      onMinted(created.secret);
    } catch (err) {
      setError(err instanceof AuthApiError ? err.message : "Failed to mint API key.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-6 rounded-lg border border-orange-200 bg-orange-50/60 p-4" data-test="setup-access-token">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <KeyRound className="mt-0.5 h-4 w-4 text-orange-700" />
          <div>
            <p className="text-[13px] font-semibold text-orange-950">
              {apiKey || revealed
                ? "Access token ready for snippets below"
                : "Generate an access token to fill the snippets below"}
            </p>
            <p className="mt-0.5 text-[12.5px] text-orange-900/80">
              Project-scoped key for <code className="font-mono">{projectId}</code>. Shown once.
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          className="bg-[#1F4B4A] text-white hover:bg-[#193F3E]"
          disabled={busy}
          onClick={() => void handleMint()}
          data-test="setup-generate-token"
        >
          {busy ? "Generating…" : apiKey || revealed ? "Generate another" : "Generate access token"}
        </Button>
      </div>
      {error ? <p className="mt-2 text-[12.5px] text-error">{error}</p> : null}
      {revealed ? (
        <div className="mt-3">
          <IntegratorCredentialsReveal
            apiKey={revealed}
            projectId={projectId}
            onDismiss={() => setRevealed(null)}
          />
        </div>
      ) : null}
    </div>
  );
}
