import { Pencil, Share2 } from "lucide-react";

import { Button } from "@/components/ui/button";

type ProjectHeaderProps = {
  projectName: string;
};

export function ProjectHeader({ projectName }: ProjectHeaderProps) {
  return (
    <div className="flex flex-col gap-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{projectName}</h1>
        <button
          type="button"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 text-gray-500 transition-colors hover:border-gray-300 hover:text-gray-700"
          aria-label="Edit project name"
        >
          <Pencil className="h-4 w-4" />
        </button>
      </div>

      <Button variant="outline" className="w-full sm:w-auto">
        <Share2 className="mr-2 h-4 w-4" />
        Share project
      </Button>
    </div>
  );
}
