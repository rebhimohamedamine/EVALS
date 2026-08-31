import { cn } from "@/lib/utils";

type EvalsMarkProps = {
  className?: string;
};

export function EvalsMark({ className }: EvalsMarkProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn("h-8 w-8 shrink-0 text-accent", className)}
      aria-hidden
    >
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path
        fill="#F7F7F8"
        d="M9 9h14.5v3.1H12.4v2.35h8.4v3.1H12.4v2.35H23.5V23H9z"
      />
    </svg>
  );
}
