"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

const sections = [
  { label: "Overview", key: "overview" },
  { label: "Logs", key: "logs" },
  { label: "Playgrounds", key: "playgrounds" },
  { label: "Experiments", key: "experiments" },
  { label: "Annotations", key: "annotations" },
];

type ProjectWorkspaceNavProps = {
  projectId: string;
};

export function ProjectWorkspaceNav({ projectId }: ProjectWorkspaceNavProps) {
  const pathname = usePathname();

  return (
    <nav className="rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
      <div className="flex flex-wrap gap-1">
        {sections.map((section) => {
          const href = `/dashboard/projects/${projectId}/${section.key}`;
          const active = pathname.startsWith(href);

          return (
            <Link
              key={section.key}
              href={href}
              className={cn(
                "rounded-md px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "bg-gray-900 text-white"
                  : "text-gray-600 hover:bg-gray-100 hover:text-gray-900",
              )}
            >
              {section.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
