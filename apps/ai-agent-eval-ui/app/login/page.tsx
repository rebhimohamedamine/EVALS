"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { EvalsMark } from "@/components/brand/EvalsMark";
import { IntegratorCredentialsReveal } from "@/components/setup/IntegratorCredentialsReveal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthApiError, bootstrap, login, needsBootstrap, signUp } from "@/lib/api/auth";
import {
  clearFreshCredentials,
  stashFreshCredentials,
} from "@/lib/setup/fresh-credentials";

type Mode = "loading" | "bootstrap" | "login" | "signup";

type FormState = {
  email: string;
  password: string;
  submitting: boolean;
  error: string | null;
};

const INITIAL_FORM_STATE: FormState = {
  email: "",
  password: "",
  submitting: false,
  error: null,
};

const COPY: Record<Exclude<Mode, "loading">, { title: string; subtitle: string; cta: string }> = {
  bootstrap: {
    title: "Create the admin account",
    subtitle: "No account exists on this instance yet — set one up to get started.",
    cta: "Create account",
  },
  login: {
    title: "Sign in",
    subtitle: "Sign in with your email and password.",
    cta: "Sign in",
  },
  signup: {
    title: "Create an account",
    subtitle: "Set up a password-protected account for this instance.",
    cta: "Sign up",
  },
};

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("loading");
  const [form, setForm] = useState<FormState>(INITIAL_FORM_STATE);
  const [bootstrapApiKey, setBootstrapApiKey] = useState<string | null>(null);

  useEffect(() => {
    needsBootstrap()
      .then(({ needsBootstrap: needed, isFreshInstance }) => {
        // Only a genuinely empty instance (zero accounts, ever) defaults to
        // the bootstrap/create-site-admin form. Once ordinary users already
        // exist, "no site admin yet" must not silently default new visitors
        // into becoming one — they want a normal account, so default to
        // signup instead.
        if (needed && isFreshInstance) setMode("bootstrap");
        else if (needed) setMode("signup");
        else setMode("login");
      })
      .catch(() => setMode("login")); // backend unreachable — fall back to the normal form, which will surface its own error on submit
  }, []);

  function goToDashboard() {
    router.push("/dashboard");
    router.refresh();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setForm((prev) => ({ ...prev, submitting: true, error: null }));
    try {
      if (mode === "bootstrap") {
        const result = await bootstrap(form.email, form.password);
        const secret = result.integratorApiKey?.secret;
        if (secret) {
          stashFreshCredentials({
            apiKey: secret,
            projectId: null,
            source: "bootstrap",
          });
          setBootstrapApiKey(secret);
          setForm((prev) => ({ ...prev, submitting: false }));
          return;
        }
      } else if (mode === "signup") {
        await signUp(form.email, form.password);
      } else {
        await login(form.email, form.password);
      }
      goToDashboard();
    } catch (err) {
      const message = err instanceof AuthApiError ? err.message : "Something went wrong. Please try again.";
      setForm((prev) => ({ ...prev, submitting: false, error: message }));
    }
  }

  if (bootstrapApiKey) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F7F8] px-4 py-10">
        <div className="w-full max-w-xl rounded-card border border-border bg-surface p-8 shadow-sm">
          <div className="mb-6 flex items-center gap-2">
            <EvalsMark />
            <span className="font-heading text-lg font-semibold text-text-primary">Evals</span>
          </div>

          <h1 className="mb-1 text-base font-semibold text-text-primary">Admin account created</h1>
          <p className="mb-6 text-[13px] text-text-secondary">
            Copy your integrator credentials before continuing. You can dismiss this later from the
            dashboard banner if you need the org onboarding step first.
          </p>

          <IntegratorCredentialsReveal
            apiKey={bootstrapApiKey}
            projectId={null}
            title="Bootstrap API key"
            description="Set EVAL_API_KEY in your agent environment. This secret will not be shown again after you leave."
            onDismiss={() => {
              clearFreshCredentials();
              goToDashboard();
            }}
            dismissLabel="Continue to dashboard"
          />
        </div>
      </div>
    );
  }

  const busy = mode === "loading" || form.submitting;
  const copy = mode === "loading" ? COPY.login : COPY[mode];

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F7F8] px-4">
      <div className="w-full max-w-sm rounded-card border border-border bg-surface p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-2">
          <EvalsMark />
          <span className="font-heading text-lg font-semibold text-text-primary">Evals</span>
        </div>

        <h1 className="mb-1 text-base font-semibold text-text-primary">{copy.title}</h1>
        <p className="mb-6 text-[13px] text-text-secondary">{copy.subtitle}</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="email" className="text-[12.5px] font-medium text-text-secondary">
              Email
            </label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              disabled={busy}
              value={form.email}
              onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
              data-test="login-email"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="text-[12.5px] font-medium text-text-secondary">
              Password
            </label>
            <Input
              id="password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              required
              minLength={mode === "login" ? undefined : 8}
              disabled={busy}
              value={form.password}
              onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
              data-test="login-password"
            />
          </div>

          {form.error ? (
            <p className="text-[12.5px] text-error" data-test="login-error">
              {form.error}
            </p>
          ) : null}

          <Button type="submit" className="w-full" disabled={busy} data-test="login-submit">
            {form.submitting ? "Please wait…" : copy.cta}
          </Button>
        </form>

        {mode === "bootstrap" ? (
          <p className="mt-4 text-center text-[12.5px] text-text-secondary">
            Already set up?{" "}
            <button
              type="button"
              className="font-medium text-text-primary underline-offset-2 hover:underline"
              onClick={() => {
                setForm(INITIAL_FORM_STATE);
                setMode("login");
              }}
              data-test="login-toggle-mode"
            >
              Sign in
            </button>
          </p>
        ) : null}

        {mode === "login" || mode === "signup" ? (
          <p className="mt-4 text-center text-[12.5px] text-text-secondary">
            {mode === "login" ? "Don't have an account? " : "Already have an account? "}
            <button
              type="button"
              className="font-medium text-text-primary underline-offset-2 hover:underline"
              onClick={() => {
                setForm(INITIAL_FORM_STATE);
                setMode(mode === "login" ? "signup" : "login");
              }}
              data-test="login-toggle-mode"
            >
              {mode === "login" ? "Sign up" : "Sign in"}
            </button>
          </p>
        ) : null}
      </div>
    </div>
  );
}
