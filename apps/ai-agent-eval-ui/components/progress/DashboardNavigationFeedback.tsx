"use client";

import { usePathname, useSearchParams } from "next/navigation";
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

import { PageLoadingSkeleton } from "@/components/progress/PageLoadingSkeleton";

type DashboardNavigationContextValue = {
  beginNavigation: (destination: string) => void;
};

const DashboardNavigationContext =
  createContext<DashboardNavigationContextValue | null>(null);

function internalDestination(anchor: HTMLAnchorElement) {
  const destination = new URL(anchor.href, window.location.href);
  if (destination.origin !== window.location.origin) return null;
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

function skeletonVariant(destination: string | null) {
  if (
    destination &&
    /\/(connectors|prompts|pipelines|experiments|integrations)(?:\/|\?|$)/.test(
      destination,
    )
  ) {
    return "list" as const;
  }
  return "table" as const;
}

export function DashboardNavigationFeedback({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pendingDestination, setPendingDestination] = useState<string | null>(
    null,
  );
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const beginNavigation = useCallback((destination: string) => {
    setPendingDestination(destination);
  }, []);

  useEffect(() => {
    setPendingDestination(null);
  }, [routeKey]);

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

  const value = useMemo(
    () => ({ beginNavigation }),
    [beginNavigation],
  );

  return (
    <DashboardNavigationContext.Provider value={value}>
      <div onClickCapture={handleClick}>
        {pendingDestination ? (
          <PageLoadingSkeleton variant={skeletonVariant(pendingDestination)} />
        ) : (
          children
        )}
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
