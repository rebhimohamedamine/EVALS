"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type CopyableBlockProps = {
  label?: string;
  value: string;
  className?: string;
  preClassName?: string;
  testId?: string;
};

export function CopyableBlock({
  label,
  value,
  className,
  preClassName,
  testId,
}: CopyableBlockProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className={cn("min-w-0", className)}>
      {label ? (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-gray-500">
            {label}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[12px]"
            onClick={() => void handleCopy()}
            data-test={testId ? `${testId}-copy` : undefined}
          >
            {copied ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      ) : (
        <div className="mb-1.5 flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[12px]"
            onClick={() => void handleCopy()}
            data-test={testId ? `${testId}-copy` : undefined}
          >
            {copied ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
      <pre
        className={cn(
          "overflow-x-auto rounded-md border border-gray-200 bg-gray-950 p-3 font-mono text-[12px] leading-5 text-gray-100",
          preClassName,
        )}
        data-test={testId}
      >
        {value}
      </pre>
    </div>
  );
}
