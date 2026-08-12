import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Sparkles } from "lucide-react";

import { Sidebar } from "@/components/Sidebar";
import { DashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { ProgressJobsProvider } from "@/components/progress/ProgressJobsProvider";
import { getApiBaseUrl } from "@/lib/api/auth-headers";

const SESSION_COOKIE_NAME = "qwery_session";

// Every page under here is session- and tenant-specific (auth-gated, reads
// the caller's own org/project data) — never eligible for static generation
// or caching. Without this, `next build` tries to prerender these pages at
// build time (no backend reachable yet in a fresh build/Docker context) and
// fails, or worse, would bake one build-time snapshot in as a static page
// served to every visitor.
export const dynamic = "force-dynamic";

type DashboardGate = "login" | "onboarding" | null;

// Gates the dashboard behind a real session, and behind having at least one
// organization — but only when auth is actually usable. An unreachable/
// misconfigured auth backend must fall through to "let the user in" rather
// than trap them in a redirect loop they have no way out of.
async function resolveDashboardGate(): Promise<DashboardGate> {
  const base = getApiBaseUrl();
  let authAvailable: boolean;
  try {
    const res = await fetch(`${base}/auth/needs-bootstrap`, { cache: "no-store" });
    authAvailable = res.ok;
  } catch {
    authAvailable = false;
  }
  if (!authAvailable) return null;

  const token = cookies().get(SESSION_COOKIE_NAME)?.value;
  if (!token) return "login";

  try {
    const res = await fetch(`${base}/auth/me`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      cache: "no-store",
    });
    if (!res.ok) return "login";

    const body = (await res.json()) as {
      identity?: { isSiteAdmin?: boolean };
      organizations?: unknown[];
    };
    const isSiteAdmin = body.identity?.isSiteAdmin ?? false;
    const organizations = Array.isArray(body.organizations) ? body.organizations : [];
    // A site admin (instance operator) manages every organization, so it's
    // never bounced into onboarding even with zero memberships of its own.
    if (!isSiteAdmin && organizations.length === 0) return "onboarding";
    return null;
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
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-gray-900 text-white">
                  <Sparkles className="h-4 w-4" />
                </span>
                <span className="text-base font-semibold text-gray-900">Evals</span>
              </div>
            </div>

            <div className="w-full max-w-[1440px]">{children}</div>
          </main>
        </div>
      </DashboardNavigationFeedback>
    </ProgressJobsProvider>
  );
}
