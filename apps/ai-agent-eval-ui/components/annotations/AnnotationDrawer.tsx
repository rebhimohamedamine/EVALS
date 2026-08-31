"use client";

import { useEffect } from "react";
import { MessageSquarePlus, X } from "lucide-react";

import { AnnotationPanel } from "@/components/annotations/AnnotationPanel";
import { cn } from "@/lib/utils";

type AnnotationDrawerProps = {
  open: boolean;
  traceId: string;
  spanId?: string | null;
  title?: string;
  theme?: "light" | "dark";
  onClose: () => void;
};

export function AnnotationDrawer({
  open,
  traceId,
  spanId,
  title = "Annotate",
  theme = "light",
  onClose,
}: AnnotationDrawerProps) {
  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[130] bg-slate-950/20"
      role="presentation"
      onMouseDown={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="annotation-drawer-title"
        className={cn(
          "absolute inset-y-0 right-0 flex w-full max-w-[480px] flex-col border-l shadow-xl",
          theme === "dark"
            ? "border-neutral-800 bg-[#111214] text-neutral-100"
            : "border-gray-200 bg-white text-gray-900",
        )}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header
          className={cn(
            "flex h-14 shrink-0 items-center justify-between gap-4 border-b px-5",
            theme === "dark" ? "border-neutral-800 bg-[#101113]" : "border-gray-200 bg-white",
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
                theme === "dark" ? "bg-violet-950 text-violet-300" : "bg-violet-50 text-[#534AB7]",
              )}
            >
              <MessageSquarePlus className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="annotation-drawer-title"
                className={cn(
                  "truncate text-base font-medium",
                  theme === "dark" ? "text-neutral-100" : "text-gray-950",
                )}
              >
                {title}
              </h2>
              <p className={cn("text-[13px]", theme === "dark" ? "text-neutral-500" : "text-gray-500")}>
                {spanId ? "Span annotation" : "Trace annotation"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition",
              theme === "dark"
                ? "border-neutral-700 bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                : "border-gray-200 bg-white text-gray-500 hover:bg-gray-100 hover:text-gray-900",
            )}
            aria-label="Close annotation panel"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <AnnotationPanel
            traceId={traceId}
            spanId={spanId}
            title={spanId ? "Span annotations" : "Trace annotations"}
          />
        </div>
      </aside>
    </div>
  );
}
