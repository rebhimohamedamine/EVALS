"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

const ACTIVE_PROJECT_STORAGE_KEY = "evals-active-project-id";

export function RedirectOrgResourceIntoProject() {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    const projectId = window.localStorage.getItem(ACTIVE_PROJECT_STORAGE_KEY)?.trim();
    const rest = pathname.replace(/^\/dashboard/, "") || "";
    if (projectId) {
      router.replace(`/dashboard/projects/${encodeURIComponent(projectId)}${rest}${window.location.search}`);
      return;
    }
    router.replace("/dashboard");
  }, [pathname, router]);

  return null;
}
