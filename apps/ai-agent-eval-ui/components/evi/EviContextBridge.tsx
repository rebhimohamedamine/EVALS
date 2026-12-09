"use client";

import { useEffect } from "react";

import { useOptionalEvi } from "@/components/evi/EviProvider";
import type { EviCurrentUIContext } from "@/types/evi";

/** Pushes page-local UI context into the shared Evi provider. */
export function EviContextBridge({
  context,
}: {
  context: EviCurrentUIContext | null;
}) {
  const evi = useOptionalEvi();
  const setUiContext = evi?.setUiContext;

  useEffect(() => {
    if (!setUiContext) return;
    setUiContext(context);
  }, [context, setUiContext]);

  return null;
}
