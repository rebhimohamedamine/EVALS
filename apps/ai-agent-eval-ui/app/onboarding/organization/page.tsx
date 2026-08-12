"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthApiError, createOrganization } from "@/lib/api/auth";

type FormState = {
  name: string;
  submitting: boolean;
  error: string | null;
};

const INITIAL_FORM_STATE: FormState = {
  name: "",
  submitting: false,
  error: null,
};

export default function CreateOrganizationPage() {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(INITIAL_FORM_STATE);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setForm((prev) => ({ ...prev, submitting: true, error: null }));
    try {
      await createOrganization(form.name.trim());
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      const message =
        err instanceof AuthApiError ? err.message : "Something went wrong. Please try again.";
      setForm((prev) => ({ ...prev, submitting: false, error: message }));
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F7F8] px-4">
      <div className="w-full max-w-sm rounded-card border border-border bg-surface p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-gray-900 text-white">
            <Sparkles className="h-4 w-4" />
          </span>
          <span className="font-heading text-lg font-semibold text-text-primary">Evals</span>
        </div>

        <h1 className="mb-1 text-base font-semibold text-text-primary">Create your organization</h1>
        <p className="mb-6 text-[13px] text-text-secondary">
          Give your team a home for its projects. You can invite others to it later.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="org-name" className="text-[12.5px] font-medium text-text-secondary">
              Organization name
            </label>
            <Input
              id="org-name"
              type="text"
              autoComplete="organization"
              required
              minLength={1}
              maxLength={120}
              disabled={form.submitting}
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              data-test="onboarding-org-name"
            />
          </div>

          {form.error ? (
            <p className="text-[12.5px] text-error" data-test="onboarding-org-error">
              {form.error}
            </p>
          ) : null}

          <Button
            type="submit"
            className="w-full"
            disabled={form.submitting || form.name.trim().length === 0}
            data-test="onboarding-org-submit"
          >
            {form.submitting ? "Please wait…" : "Continue"}
          </Button>
        </form>
      </div>
    </div>
  );
}
