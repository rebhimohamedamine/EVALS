import { ArrowRight, ExternalLink, GitBranch } from "lucide-react";



import {

  formatRelativeTime,

  formatVariantRefDisplay,

  hasCommitMetadata,

  shortSha,

} from "@/components/experiments/experiment-utils";

import { cn } from "@/lib/utils";

import type { ExperimentRunVariant } from "@/types/repository-experiments";



type GitRefDisplayProps = {

  variant: ExperimentRunVariant;

  role?: "base" | "compare";

  compact?: boolean;

  className?: string;

};



export function GitRefDisplay({ variant, role, compact, className }: GitRefDisplayProps) {

  const refDisplay = formatVariantRefDisplay(variant);

  const commitInfoAvailable = hasCommitMetadata(variant);



  return (

    <div className={cn("min-w-0", className)}>

      <div className="flex flex-wrap items-center gap-1.5">

        <GitBranch className="h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden="true" />

        {role ? (

          <span className="text-[13px] text-gray-500">{role === "base" ? "Base:" : "Compare:"}</span>

        ) : null}

        {refDisplay.format === "branch-sha" ? (

          <>

            <span className="truncate text-[13px] font-medium text-gray-900">{refDisplay.primary}</span>

            <span className="text-[13px] text-gray-400">·</span>

            <span

              className="font-mono text-[11px] text-gray-500"

              title={refDisplay.tooltip ?? undefined}

            >

              {refDisplay.secondary}

            </span>

          </>

        ) : (

          <span

            className="max-w-[280px] truncate text-[13px] font-medium text-gray-900"

            title={refDisplay.tooltip ?? undefined}

          >

            {refDisplay.primary}

          </span>

        )}

      </div>

      {!compact && (

        <div className="mt-1 space-y-0.5 pl-5">

          {commitInfoAvailable ? (

            <>

              {variant.commitMessage?.trim() ? (

                <p className="truncate text-[13px] text-gray-700">{variant.commitMessage}</p>

              ) : null}

              {variant.authorName?.trim() || variant.committedAt ? (

                <p className="text-[12px] text-gray-500">

                  {variant.authorName?.trim() ?? ""}

                  {variant.authorName?.trim() && variant.committedAt ? " · " : ""}

                  {variant.committedAt ? formatRelativeTime(variant.committedAt) : ""}

                </p>

              ) : null}

            </>

          ) : (

            <p className="text-[12px] italic text-gray-500">Commit info unavailable</p>

          )}

        </div>

      )}

    </div>

  );

}



export function GitRefRow({

  baseline,

  candidate,

  className,

}: {

  baseline?: ExperimentRunVariant;

  candidate?: ExperimentRunVariant;

  className?: string;

}) {

  if (!baseline || !candidate) return null;



  return (

    <div className={cn("flex flex-wrap items-center gap-2 text-[13px]", className)}>

      <GitRefDisplay variant={baseline} role="base" compact />

      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden="true" />

      <GitRefDisplay variant={candidate} role="compare" compact />

    </div>

  );

}



export function GitContextBar({

  baseline,

  candidate,

  repositoryName,

  className,

}: {

  baseline?: ExperimentRunVariant;

  candidate?: ExperimentRunVariant;

  repositoryName?: string;

  className?: string;

}) {

  if (!baseline || !candidate) return null;



  return (

    <section

      className={cn(

        "flex flex-col gap-4 border-b border-gray-200 bg-gray-50/80 px-5 py-4 lg:flex-row lg:items-center lg:justify-between",

        className,

      )}

    >

      <div className="grid min-w-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-start">

        <GitRefDisplay variant={baseline} role="base" />

        <div className="hidden items-center justify-center text-[12px] font-medium uppercase tracking-wide text-gray-400 lg:flex">

          vs

        </div>

        <GitRefDisplay variant={candidate} role="compare" />

      </div>

      <a

        href={`https://github.com/${repositoryName ?? "org/repo"}/compare/${shortSha(baseline.gitSha)}...${shortSha(candidate.gitSha)}`}

        target="_blank"

        rel="noreferrer"

        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-[13px] font-medium text-gray-700 hover:bg-gray-50"

      >

        View diff on GitHub

        <ExternalLink className="h-3.5 w-3.5" />

      </a>

    </section>

  );

}


