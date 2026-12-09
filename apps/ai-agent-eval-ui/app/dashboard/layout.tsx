import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { EvalsMark } from "@/components/brand/EvalsMark";
import { Sidebar } from "@/components/Sidebar";
import { EviShell } from "@/components/evi/EviShell";
import { DashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { ProgressJobsProvider } from "@/components/progress/ProgressJobsProvider";
import { PendingIntegratorCredentials } from "@/components/setup/PendingIntegratorCredentials";
import { getApiBaseUrl } from "@/lib/api/auth-headers";

const SESSION_COOKIE_NAME = "qwery_session";
const AUTH_GATE_TTL_MS = 30_000;

// Every page under here is session- and tenant-specific (auth-gated, reads
// the caller's own org/project data) — never eligible for static generation
// or caching. Without this, `next build` tries to prerender these pages at
// build time (no backend reachable yet in a fresh build/Docker context) and
// fails, or worse, would bake one build-time snapshot in as a static page
// served to every visitor.
export const dynamic = "force-dynamic";

type DashboardGate = "login" | "onboarding" | null;

// Soft navigations re-run this layout every time. Without a short TTL cache
// that's two serial auth round-trips on every sidebar click, stacked on top
// of the destination page's own data fetch.
const authGateCache = new Map<
  string,
  { gate: DashboardGate; expiresAt: number }
>();
let authAvailableCache: { value: boolean; expiresAt: number } | null = null;

// Gates the dashboard behind a real session, and behind having at least one
// organization — but only when auth is actually usable. An unreachable/
// misconfigured auth backend must fall through to "let the user in" rather
// than trap them in a redirect loop they have no way out of.
async function resolveDashboardGate(): Promise<DashboardGate> {
  const base = getApiBaseUrl();
  let authAvailable: boolean;
  if (authAvailableCache && authAvailableCache.expiresAt > Date.now()) {
    authAvailable = authAvailableCache.value;
  } else {
    try {
      const res = await fetch(`${base}/auth/needs-bootstrap`, {
        cache: "no-store",
      });
      authAvailable = res.ok;
    } catch {
      authAvailable = false;
    }
    authAvailableCache = {
      value: authAvailable,
      expiresAt: Date.now() + AUTH_GATE_TTL_MS,
    };
  }
  if (!authAvailable) return null;

  const token = cookies().get(SESSION_COOKIE_NAME)?.value;
  if (!token) return "login";

  const cached = authGateCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.gate;
  }

  try {
    const res = await fetch(`${base}/auth/me`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      cache: "no-store",
    });
    if (!res.ok) {
      authGateCache.delete(token);
      return "login";
    }

    const body = (await res.json()) as {
      identity?: { isSiteAdmin?: boolean };
      organizations?: unknown[];
    };
    const isSiteAdmin = body.identity?.isSiteAdmin ?? false;
    const organizations = Array.isArray(body.organizations) ? body.organizations : [];
    // A site admin (instance operator) manages every organization, so it's
    // never bounced into onboarding even with zero memberships of its own.
    const gate: DashboardGate =
      !isSiteAdmin && organizations.length === 0 ? "onboarding" : null;
    authGateCache.set(token, { gate, expiresAt: Date.now() + AUTH_GATE_TTL_MS });
    return gate;
  } catch {
    return null; // backend became unreachable mid-check — don't trap the user
  }
}

export default async function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const gate = await resolveDashboardGate();
  if (gate === "login") {
    redirect("/login");
  }
  if (gate === "onboarding") {
    redirect("/onboarding/organization");
  }

  return (
    <ProgressJobsProvider>
      <DashboardNavigationFeedback>
        <div className="flex h-screen overflow-hidden bg-[#F7F7F8]">
          <Sidebar />

          <main className="min-w-0 flex-1 overflow-y-auto bg-[#F7F7F8]">
            <div className="border-b border-gray-200 bg-white/95 px-4 py-3 sm:px-6 lg:hidden">
              <div className="flex items-center gap-2">
                <EvalsMark className="h-7 w-7" />
                <span className="text-base font-semibold text-gray-900">Evals</span>
              </div>
            </div>

            <PendingIntegratorCredentials />

            <EviShell>
              <div className="w-full max-w-[1440px]">{children}</div>
            </EviShell>
          </main>
        </div>
      </DashboardNavigationFeedback>
    </ProgressJobsProvider>
  );
}
