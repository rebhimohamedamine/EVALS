"use client";

import { Search, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type HeaderProps = {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  activeTab: "all" | "bookmarked";
  onTabChange: (value: "all" | "bookmarked") => void;
};

export function Header({
  searchQuery,
  onSearchChange,
  activeTab,
  onTabChange,
}: HeaderProps) {
  return (
    <header className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-gray-200 px-4 py-5 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-[26px] font-semibold leading-tight text-gray-900">
            Welcome to Evals!
          </h1>
        </div>

        <Button className="h-10 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 px-5 text-white shadow-sm hover:from-purple-700 hover:to-indigo-700">
          Create new project
        </Button>
      </div>

      <div className="flex flex-col gap-3 px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="relative w-full max-w-xl">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
            <Input
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Search"
              className="h-10 pl-9"
            />
          </div>

          <div className="flex items-center gap-2">
            <Tabs
              value={activeTab}
              onValueChange={(value) => onTabChange(value as "all" | "bookmarked")}
            >
              <TabsList>
                <TabsTrigger value="all">All projects</TabsTrigger>
                <TabsTrigger value="bookmarked">Bookmarked</TabsTrigger>
              </TabsList>
            </Tabs>

            <Button
              variant="outline"
              size="icon"
              className="h-10 w-10 rounded-md"
              aria-label="Filter projects"
            >
              <SlidersHorizontal className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
