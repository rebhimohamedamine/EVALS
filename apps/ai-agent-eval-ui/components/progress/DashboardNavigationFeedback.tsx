"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

type DashboardNavigationContextValue = {
  beginNavigation: (destination: string) => void;
  pendingPathname: string | null;
};

const DashboardNavigationContext =
  createContext<DashboardNavigationContextValue | null>(null);

function internalDestination(anchor: HTMLAnchorElement) {
  const destination = new URL(anchor.href, window.location.href);
  if (destination.origin !== window.location.origin) return null;
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

function pathnameOf(destination: string) {
  try {
    return new URL(destination, window.location.origin).pathname;
  } catch {
    return null;
  }
}

function isSoftNavigation(destination: string, currentPathname: string) {
  const nextPath = pathnameOf(destination);
  return nextPath === currentPathname;
}

export function DashboardNavigationFeedback({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [pendingDestination, setPendingDestination] = useState<string | null>(
    null,
  );

  const beginNavigation = useCallback(
    (destination: string) => {
      if (isSoftNavigation(destination, pathname)) {
        setPendingDestination(null);
        return;
      }
      setPendingDestination(destination);
    },
    [pathname],
  );

  // Pathname-only clear — do NOT subscribe to useSearchParams here.
  // That hook in the dashboard layout (no Suspense) opts the whole shell
  // into CSR bailout and can leave soft navigations spinning forever on
  // cold routes like Dashboards / Diagnostics.
  useEffect(() => {
    setPendingDestination(null);
  }, [pathname]);

  useEffect(() => {
    if (!pendingDestination) return;
    const timer = window.setTimeout(() => setPendingDestination(null), 8_000);
    return () => window.clearTimeout(timer);
  }, [pendingDestination]);

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const target = event.target as HTMLElement;
    const anchor = target.closest("a");
    if (
      !anchor ||
      anchor.target === "_blank" ||
      anchor.hasAttribute("download")
    ) {
      return;
    }

    const destination = internalDestination(anchor);
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (!destination || destination === current) return;
    beginNavigation(destination);
  }

  const pendingPathname = pendingDestination
    ? pathnameOf(pendingDestination)
    : null;

  const value = useMemo(
    () => ({ beginNavigation, pendingPathname }),
    [beginNavigation, pendingPathname],
  );

  return (
    <DashboardNavigationContext.Provider value={value}>
      <div onClickCapture={handleClick} className="relative min-h-full">
        {pendingDestination ? (
          <div
            className="pointer-events-none fixed inset-x-0 top-0 z-[200] h-0.5 overflow-hidden bg-violet-100/40"
            role="progressbar"
            aria-label="Loading page"
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full w-1/3 animate-nav-progress bg-[#1F4B4A]" />
          </div>
        ) : null}
        {children}
      </div>
    </DashboardNavigationContext.Provider>
  );
}

export function useDashboardNavigationFeedback() {
  const context = useContext(DashboardNavigationContext);
  if (!context) {
    throw new Error(
      "useDashboardNavigationFeedback must be used within DashboardNavigationFeedback.",
    );
  }
  return context;
}

/** Active path for nav highlighting — pending destination wins while loading. */
export function useNavigationPathname() {
  const pathname = usePathname();
  const context = useContext(DashboardNavigationContext);
  return context?.pendingPathname ?? pathname;
}
