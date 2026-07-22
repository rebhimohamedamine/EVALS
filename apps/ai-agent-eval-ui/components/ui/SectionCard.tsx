import * as React from "react";

import { cn } from "@/lib/utils";

type SectionCardProps = {
  title: React.ReactNode;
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
      <div className="h-9 rounded-md bg-border/50" />
      <div className="h-9 rounded-md bg-border/50" />
      <div className="h-9 rounded-md bg-border/50" />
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
        "rounded-card border border-border bg-surface",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
        <div className="space-y-1">
          <h2 className="font-heading text-[13px] font-semibold text-text-primary">{title}</h2>
          {description ? <p className="text-[12.5px] text-text-secondary">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>

      <div className={cn("px-5 py-4 sm:px-6", bodyClassName)}>
        {loading ? <SectionCardSkeleton /> : children}
      </div>
    </section>
  );
}
