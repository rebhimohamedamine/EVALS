import * as React from "react";

import { cn } from "@/lib/utils";

type SectionCardProps = {
  title: string;
  description?: string;
  action?: React.ReactNode;
  loading?: boolean;
  className?: string;
  bodyClassName?: string;
  children?: React.ReactNode;
};

function SectionCardSkeleton() {
  return (
    <div className="space-y-3 animate-pulse">
      <div className="h-9 rounded-lg bg-gray-100" />
      <div className="h-9 rounded-lg bg-gray-100" />
      <div className="h-9 rounded-lg bg-gray-100" />
    </div>
  );
}

export function SectionCard({
  title,
  description,
  action,
  loading = false,
  className,
  bodyClassName,
  children,
}: SectionCardProps) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-gray-200 bg-white shadow-sm transition-shadow hover:shadow-md",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-5 py-4 sm:px-6">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          {description ? <p className="text-sm text-gray-500">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>

      <div className={cn("px-5 py-4 sm:px-6", bodyClassName)}>
        {loading ? <SectionCardSkeleton /> : children}
      </div>
    </section>
  );
}
