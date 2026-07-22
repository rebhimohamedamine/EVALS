"use client";

import { Building2, Plus, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type HeaderProps = {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onNewProject: () => void;
};

export function Header({
  searchQuery,
  onSearchChange,
  onNewProject,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-surface px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2 text-[13px] text-text-secondary">
        <Building2 className="h-4 w-4 shrink-0" />
        <span className="truncate">
          Organization: <span className="text-text-primary">Workspace</span>
        </span>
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
