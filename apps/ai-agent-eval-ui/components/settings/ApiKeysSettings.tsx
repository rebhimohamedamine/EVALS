"use client";

import { useEffect, useState } from "react";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  AuthApiError,
  createApiKey,
  listApiKeys,
  listMyOrganizations,
  revokeApiKey,
  type ApiKey,
  type Organization,
} from "@/lib/api/auth";

// Shared with app/dashboard/page.tsx's org switcher — keys shown here
// always match whichever org the Home page header currently has active.
const ACTIVE_ORG_STORAGE_KEY = "evals-active-org-id";

type State = {
  loading: boolean;
  organizations: Organization[];
  activeOrgId: string | null;
  apiKeys: ApiKey[];
  newKeyName: string;
  creating: boolean;
  error: string | null;
  // The raw secret is only ever visible right after creation — shown once,
  // then discarded from memory on refresh/unmount, matching the backend's
  // "never stored, never re-derivable" contract.
  revealedSecret: string | null;
};

const INITIAL_STATE: State = {
  loading: true,
  organizations: [],
  activeOrgId: null,
  apiKeys: [],
  newKeyName: "",
  creating: false,
  error: null,
  revealedSecret: null,
};

export function ApiKeysSettings({ embedded = false }: { embedded?: boolean }) {
  const [state, setState] = useState<State>(INITIAL_STATE);

  async function loadKeysFor(orgId: string | null) {
    try {
      const apiKeys = await listApiKeys({ orgId: orgId ?? undefined });
      setState((prev) => ({ ...prev, apiKeys, error: null }));
    } catch (err) {
      const message = err instanceof AuthApiError ? err.message : "Failed to load API keys.";
      setState((prev) => ({ ...prev, error: message }));
    }
  }

  useEffect(() => {
    let subscribed = true;

    async function init() {
      try {
        const organizations = await listMyOrganizations();
        if (!subscribed) return;

        const stored = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
        const activeOrgId =
          organizations.find((org) => org.id === stored)?.id ?? organizations[0]?.id ?? null;

        setState((prev) => ({ ...prev, organizations, activeOrgId, loading: false }));
        await loadKeysFor(activeOrgId);
      } catch (err) {
        if (!subscribed) return;
        const message =
          err instanceof AuthApiError ? err.message : "Failed to load organizations.";
        setState((prev) => ({ ...prev, loading: false, error: message }));
      }
    }

    void init();
    return () => {
      subscribed = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!state.newKeyName.trim()) return;
    setState((prev) => ({ ...prev, creating: true, error: null }));
    try {
      const created = await createApiKey(state.newKeyName.trim(), { orgId: state.activeOrgId });
      setState((prev) => ({
        ...prev,
        creating: false,
        newKeyName: "",
        revealedSecret: created.secret,
        apiKeys: [created, ...prev.apiKeys],
      }));
    } catch (err) {
      const message = err instanceof AuthApiError ? err.message : "Failed to generate a key.";
      setState((prev) => ({ ...prev, creating: false, error: message }));
    }
  }

  async function handleRevoke(id: string) {
    setState((prev) => ({
      ...prev,
      apiKeys: prev.apiKeys.filter((key) => key.id !== id),
    }));
    try {
      await revokeApiKey(id);
    } catch {
      // Revocation is best-effort from the UI's perspective — refresh to
      // reconcile with the server's actual state either way.
    } finally {
      void loadKeysFor(state.activeOrgId);
    }
  }

  async function handleCopy(secret: string) {
    await navigator.clipboard.writeText(secret);
  }

  const activeOrg = state.organizations.find((org) => org.id === state.activeOrgId) ?? null;
  // Zero organizations only happens for a site admin who never joined one
  // (the onboarding gate exempts them) — they still manage unrestricted,
  // instance-wide keys, so this isn't an error state.
  const scopeDescription = state.loading
    ? "Loading…"
    : activeOrg
      ? `Scoped to ${activeOrg.name}. Put a key in your app's environment as EVAL_API_KEY (and EVAL_PROJECT_ID for your project slug) to send traces and run evaluations.`
      : "Put a key in your app's environment as EVAL_API_KEY (and EVAL_PROJECT_ID for your project slug) to send traces and run evaluations.";

  return (
    <div className={embedded ? "w-full min-w-0" : "min-h-[calc(100vh-5rem)] w-full min-w-0 bg-white"}>
      {embedded ? null : (
        <header className="border-b border-gray-200 px-5 py-5">
          <h1 className="text-xl font-semibold text-gray-900">Settings</h1>
          <p className="mt-1 text-[13px] text-gray-500">
            Manage API keys used to connect your agents and tools to Evals.
          </p>
        </header>
      )}

      <div className={embedded ? "space-y-6" : "max-w-2xl space-y-6 p-5"}>
        <SectionCard
          title="API keys"
          description={scopeDescription}
          action={
            <form onSubmit={handleGenerate} className="flex items-center gap-2">
              <Input
                type="text"
                placeholder="Key name (e.g. production)"
                value={state.newKeyName}
                disabled={state.creating || state.loading}
                onChange={(e) => setState((prev) => ({ ...prev, newKeyName: e.target.value }))}
                className="h-9 w-56 text-[13px]"
                data-test="settings-new-key-name"
              />
              <Button
                type="submit"
                size="sm"
                disabled={state.creating || state.loading || !state.newKeyName.trim()}
                data-test="settings-generate-key"
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {state.creating ? "Generating…" : "Generate key"}
              </Button>
            </form>
          }
        >
          {state.error ? (
            <p className="mb-3 text-[12.5px] text-error" data-test="settings-error">
              {state.error}
            </p>
          ) : null}

          {state.revealedSecret ? (
            <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3">
              <p className="mb-2 text-[12.5px] font-medium text-amber-900">
                Copy this key now — you won&apos;t be able to see it again.
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 truncate rounded-md bg-white px-3 py-2 font-mono text-[13px] text-gray-900">
                  {state.revealedSecret}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopy(state.revealedSecret as string)}
                  data-test="settings-copy-key"
                >
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  Copy
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setState((prev) => ({ ...prev, revealedSecret: null }))}
                >
                  Done
                </Button>
              </div>
            </div>
          ) : null}

          {!state.loading && state.apiKeys.length === 0 ? (
            <p className="text-[13px] text-gray-500">No API keys yet — generate one above.</p>
          ) : (
            <ul className="divide-y divide-border">
              {state.apiKeys.map((key) => (
                <li key={key.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <KeyRound className="h-4 w-4 shrink-0 text-gray-400" />
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-gray-900">{key.name}</p>
                      <p className="text-[12px] text-gray-500">
                        Created {new Date(key.createdAt).toLocaleDateString()}
                        {key.revokedAt ? " · revoked" : ""}
                      </p>
                    </div>
                  </div>
                  {!key.revokedAt ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRevoke(key.id)}
                      data-test="settings-revoke-key"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-gray-400" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
