"use client";

import { EviDrawer } from "@/components/evi/EviDrawer";
import { EviProvider } from "@/components/evi/EviProvider";

export function EviShell({ children }: { children: React.ReactNode }) {
  return (
    <EviProvider>
      <div
        className="min-h-full transition-[padding] duration-200 ease-out"
        style={{ paddingRight: "var(--evi-dock-width, 36px)" }}
      >
        {children}
      </div>
      <EviDrawer />
    </EviProvider>
  );
}
