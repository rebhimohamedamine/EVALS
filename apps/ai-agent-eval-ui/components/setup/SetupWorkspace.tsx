"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { FlavourPicker } from "@/components/setup/FlavourPicker";
import { ManualSetupScreen } from "@/components/setup/ManualSetupScreen";
import { SetupAccessTokenCard } from "@/components/setup/SetupAccessTokenCard";
import { ViaCodingAgentScreen } from "@/components/setup/ViaCodingAgentScreen";
import { ViaMcpScreen } from "@/components/setup/ViaMcpScreen";
import { ViaPlatformScreen } from "@/components/setup/ViaPlatformScreen";
import { Button } from "@/components/ui/button";
import { getApiBaseUrl } from "@/lib/api/auth-headers";
import { type SetupFlavour } from "@/lib/setup/catalog";

const FLAVOUR_STEPS = new Set<SetupFlavour>([
  "platform",
  "coding-agent",
  "mcp",
  "manual",
]);

function parseStep(raw: string | null): SetupFlavour | "flavour" {
  if (raw && FLAVOUR_STEPS.has(raw as SetupFlavour)) return raw as SetupFlavour;
  return "flavour";
}

type SetupWorkspaceProps = {
  projectId: string;
};

export function SetupWorkspace({ projectId }: SetupWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const step = parseStep(searchParams.get("step"));
  const baseUrl = useMemo(() => getApiBaseUrl(), []);
  const [apiKey, setApiKey] = useState<string | null>(null);

  const setStep = useCallback(
    (next: SetupFlavour | "flavour") => {
      const url = new URL(
        `/dashboard/projects/${encodeURIComponent(projectId)}/setup`,
        window.location.origin,
      );
      if (next !== "flavour") url.searchParams.set("step", next);
      router.replace(`${url.pathname}${url.search}`);
    },
    [projectId, router],
  );

  return (
    <div className="px-4 py-6 sm:px-6 lg:px-8" data-test="setup-workspace">
      {step !== "flavour" ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mb-4 -ml-2 text-gray-600"
          onClick={() => setStep("flavour")}
          data-test="setup-back"
        >
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          All flavours
        </Button>
      ) : null}

      {step !== "flavour" && step !== "platform" ? (
        <SetupAccessTokenCard
          projectId={projectId}
          apiKey={apiKey}
          onMinted={setApiKey}
        />
      ) : null}

      {step === "flavour" ? <FlavourPicker onSelect={setStep} /> : null}
      {step === "platform" ? <ViaPlatformScreen projectId={projectId} /> : null}
      {step === "coding-agent" ? (
        <ViaCodingAgentScreen projectId={projectId} apiKey={apiKey} baseUrl={baseUrl} />
      ) : null}
      {step === "mcp" ? (
        <ViaMcpScreen projectId={projectId} apiKey={apiKey} baseUrl={baseUrl} />
      ) : null}
      {step === "manual" ? (
        <ManualSetupScreen projectId={projectId} apiKey={apiKey} baseUrl={baseUrl} />
      ) : null}
    </div>
  );
}
