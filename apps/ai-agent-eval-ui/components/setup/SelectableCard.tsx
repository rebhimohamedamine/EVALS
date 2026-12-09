"use client";

import { cn } from "@/lib/utils";

type SelectableCardProps = {
  title: string;
  description?: string;
  selected?: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
  /** When true, skip the tinted icon chip (for brand logos that are already squares). */
  plainIcon?: boolean;
  testId?: string;
  className?: string;
};

export function SelectableCard({
  title,
  description,
  selected = false,
  onClick,
  icon,
  plainIcon = false,
  testId,
  className,
}: SelectableCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-test={testId}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg border bg-white px-4 py-3 text-left transition-colors",
        selected
          ? "border-[#1F4B4A] ring-1 ring-[#1F4B4A]/30"
          : "border-gray-200 hover:border-gray-300 hover:bg-gray-50",
        className,
      )}
    >
      {icon ? (
        plainIcon ? (
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center">{icon}</span>
        ) : (
          <span
            className={cn(
              "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md",
              selected ? "bg-[#1F4B4A]/10 text-[#1F4B4A]" : "bg-orange-50 text-orange-700",
            )}
          >
            {icon}
          </span>
        )
      ) : null}
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold text-gray-900">{title}</span>
        {description ? (
          <span className="mt-0.5 block text-[12.5px] text-gray-500">{description}</span>
        ) : null}
      </span>
    </button>
  );
}
