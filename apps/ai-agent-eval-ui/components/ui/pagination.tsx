"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

type PaginationProps = {
  pageIndex: number;
  totalPages: number;
  onPageChange: (pageIndex: number) => void;
  className?: string;
};

function pageItems(pageIndex: number, totalPages: number) {
  const currentPage = pageIndex + 1;
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5, "end-ellipsis", totalPages] as const;
  }

  if (currentPage >= totalPages - 3) {
    return [
      1,
      "start-ellipsis",
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ] as const;
  }

  return [
    1,
    "start-ellipsis",
    currentPage - 1,
    currentPage,
    currentPage + 1,
    "end-ellipsis",
    totalPages,
  ] as const;
}

export function Pagination({
  pageIndex,
  totalPages,
  onPageChange,
  className,
}: PaginationProps) {
  const safeTotalPages = Math.max(1, totalPages);
  const items = pageItems(pageIndex, safeTotalPages);

  return (
    <nav
      className={cn(
        "flex items-center justify-center gap-2 border-t border-border px-4 py-3",
        className,
      )}
      aria-label="Pagination"
    >
      <button
        type="button"
        onClick={() => onPageChange(Math.max(0, pageIndex - 1))}
        disabled={pageIndex === 0}
        className="inline-flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-medium text-text-primary transition hover:border-text-tertiary hover:bg-accent-soft disabled:cursor-not-allowed disabled:bg-transparent disabled:text-text-tertiary"
      >
        <ChevronLeft className="h-4 w-4" />
        Previous
      </button>

      <div className="flex items-center gap-1">
        {items.map((item) =>
          typeof item === "number" ? (
            <button
              key={item}
              type="button"
              onClick={() => onPageChange(item - 1)}
              aria-current={item === pageIndex + 1 ? "page" : undefined}
              className={cn(
                "flex h-10 min-w-10 items-center justify-center rounded-control px-3 text-sm font-medium transition",
                item === pageIndex + 1
                  ? "bg-accent text-white"
                  : "text-text-primary hover:bg-accent-soft",
              )}
            >
              {item}
            </button>
          ) : (
            <span
              key={item}
              className="flex h-10 min-w-8 items-center justify-center text-sm text-text-tertiary"
              aria-hidden="true"
            >
              …
            </span>
          ),
        )}
      </div>

      <button
        type="button"
        onClick={() =>
          onPageChange(Math.min(safeTotalPages - 1, pageIndex + 1))
        }
        disabled={pageIndex >= safeTotalPages - 1}
        className="inline-flex h-10 items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-medium text-text-primary transition hover:border-text-tertiary hover:bg-accent-soft disabled:cursor-not-allowed disabled:bg-transparent disabled:text-text-tertiary"
      >
        Next
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}
