"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { PLATFORM_ACTIONS } from "@/lib/setup/catalog";

type ViaPlatformScreenProps = {
  projectId: string;
};

export function ViaPlatformScreen({ projectId }: ViaPlatformScreenProps) {
  const root = `/dashboard/projects/${encodeURIComponent(projectId)}`;

  return (
    <div className="mx-auto w-full max-w-2xl" data-test="setup-via-platform">
      <h1 className="text-xl font-semibold text-gray-950">Via the Platform</h1>
      <p className="mt-1 text-[13px] text-gray-500">
        Configure evaluations and explore telemetry directly in the dashboard — no SDK required for
        these workflows.
      </p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {PLATFORM_ACTIONS.map((action) => (
          <Link
            key={action.id}
            href={`${root}${action.pathSuffix}`}
            className="rounded-lg border border-gray-200 bg-white p-4 transition-colors hover:border-[#1F4B4A]/40 hover:bg-gray-50"
            data-test={`setup-platform-${action.id}`}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] font-semibold text-gray-900">{action.title}</p>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-gray-400" />
            </div>
            <p className="mt-1 text-[12.5px] text-gray-500">{action.description}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
