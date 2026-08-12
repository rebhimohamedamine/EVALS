import { AiConnectorTester } from "@/components/connectors/AiConnectorTester";
import { fetchEvalConnectors } from "@/lib/api/evaluation";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";
import type { EvalConnector } from "@/types/nocode-pipeline";

type ConnectorsPageProps = {
  searchParams?: {
    projectId?: string;
  };
};

export default async function ConnectorsPage({ searchParams }: ConnectorsPageProps) {
  const projectId = searchParams?.projectId?.trim() || undefined;
  let connectors: EvalConnector[] = [];

  try {
    connectors = await fetchEvalConnectors(projectId, forwardedCookieHeader());
  } catch {
    connectors = [];
  }

  return <AiConnectorTester initialConnectors={connectors} />;
}
