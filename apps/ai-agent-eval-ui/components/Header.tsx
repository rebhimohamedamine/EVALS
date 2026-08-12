"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, ChevronDown, Plus, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Organization } from "@/lib/api/auth";
import { cn } from "@/lib/utils";

type HeaderProps = {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onNewProject: () => void;
  organizations: Organization[];
  activeOrgId: string | null;
  onOrgChange: (orgId: string) => void;
};

export function Header({
  searchQuery,
  onSearchChange,
  onNewProject,
  organizations,
  activeOrgId,
  onOrgChange,
}: HeaderProps) {
  const [orgPickerOpen, setOrgPickerOpen] = useState(false);
  const orgPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!orgPickerOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (orgPickerRef.current && !orgPickerRef.current.contains(event.target as Node)) {
        setOrgPickerOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [orgPickerOpen]);

  const activeOrg = organizations.find((org) => org.id === activeOrgId) ?? null;
  const hasOrganizations = organizations.length > 0;

  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-surface px-4 sm:px-6">
      <div ref={orgPickerRef} className="relative flex min-w-0 items-center gap-2 text-[13px] text-text-secondary">
        <Building2 className="h-4 w-4 shrink-0" />
        <button
          type="button"
          onClick={() => hasOrganizations && setOrgPickerOpen((open) => !open)}
          disabled={!hasOrganizations}
          className="flex min-w-0 items-center gap-1 truncate text-text-secondary hover:text-text-primary disabled:cursor-default disabled:hover:text-text-secondary"
          aria-expanded={orgPickerOpen}
          aria-label="Switch organization"
        >
          <span className="truncate">
            {activeOrg ? (
              <span className="text-text-primary">{activeOrg.name}</span>
            ) : (
              "No organization"
            )}
          </span>
          {hasOrganizations ? (
            <ChevronDown
              className={cn("h-3.5 w-3.5 shrink-0 transition-transform", orgPickerOpen && "rotate-180")}
            />
          ) : null}
        </button>

        {orgPickerOpen ? (
          <div className="absolute left-0 top-full z-30 mt-1 max-h-52 w-56 overflow-auto rounded-lg border border-border bg-surface py-1 shadow-lg">
            {organizations.map((org) => {
              const isCurrent = org.id === activeOrgId;
              return (
                <button
                  key={org.id}
                  type="button"
                  onClick={() => {
                    onOrgChange(org.id);
                    setOrgPickerOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent-soft",
                    isCurrent ? "bg-accent-soft font-medium text-text-primary" : "text-text-secondary",
                  )}
                >
                  <span className="truncate">{org.name}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative hidden w-[200px] sm:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-tertiary" />
          <Input
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search projects"
            className="h-8 rounded-control border-border bg-background pl-8 text-[13px] focus-visible:ring-1 focus-visible:ring-accent/30"
          />
        </div>

        <Button
          className="h-8 gap-1.5 rounded-control px-3 text-[13px]"
          onClick={onNewProject}
        >
          <Plus className="h-3.5 w-3.5" />
          New project
        </Button>
      </div>
    </header>
  );
}
