"use client";

import { ArrowRight, Code2, Monitor, Terminal, MessageSquare } from "lucide-react";

import { SelectableCard } from "@/components/setup/SelectableCard";
import { SETUP_FLAVOURS, type SetupFlavour } from "@/lib/setup/catalog";

const ICONS: Record<SetupFlavour, React.ReactNode> = {
  platform: <Monitor className="h-4 w-4" />,
  "coding-agent": <Terminal className="h-4 w-4" />,
  mcp: <MessageSquare className="h-4 w-4" />,
  manual: <Code2 className="h-4 w-4" />,
};

type FlavourPickerProps = {
  onSelect: (flavour: SetupFlavour) => void;
};

export function FlavourPicker({ onSelect }: FlavourPickerProps) {
  return (
    <div className="mx-auto w-full max-w-xl" data-test="setup-flavour-picker">
      <h1 className="text-xl font-semibold text-gray-950">Pick your flavour</h1>
      <p className="mt-1 text-[13px] text-gray-500">
        Choose a starting point. You can explore the rest anytime.
      </p>
      <div className="mt-6 space-y-3">
        {SETUP_FLAVOURS.map((flavour) => (
          <SelectableCard
            key={flavour.id}
            title={flavour.title}
            description={flavour.description}
            icon={ICONS[flavour.id]}
            onClick={() => onSelect(flavour.id)}
            testId={`setup-flavour-${flavour.id}`}
            className="group"
          />
        ))}
      </div>
      <p className="mt-4 flex items-center gap-1 text-[12px] text-gray-400">
        All paths end in the same observability explorer
        <ArrowRight className="h-3 w-3" />
      </p>
    </div>
  );
}
