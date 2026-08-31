"use client";

import { useState } from "react";
import { Copy } from "lucide-react";

import { cn } from "@/lib/utils";

export function CopyableId({
  value,
  truncate = 8,
  className,
}: {
  value: string;
  truncate?: number;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard permission denied/unavailable — no-op.
    }
  }

  const label =
    truncate > 0 && value.length > truncate ? value.slice(0, truncate) : value;

  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={value}
      className={cn(
        "inline-flex items-center gap-1 font-mono text-xs text-text-secondary transition-colors hover:text-accent",
        className,
      )}
    >
      {copied ? "Copied" : label}
      <Copy className="h-3 w-3 shrink-0" />
    </button>
  );
}
