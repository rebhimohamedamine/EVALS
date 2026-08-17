import { AiConnectorTester } from "@/components/connectors/AiConnectorTester";
import { fetchEvalConnectors } from "@/lib/api/evaluation";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";
import type { EvalConnector } from "@/types/nocode-pipeline";

type ConnectorsPageProps = {
  params: {
    id: string;
  };
};

export default async function ProjectConnectorsPage({ params }: ConnectorsPageProps) {
  const projectId = params.id;
  let connectors: EvalConnector[] = [];

  try {
    connectors = await fetchEvalConnectors(projectId, forwardedCookieHeader());
  } catch {
    connectors = [];
  }

  return <AiConnectorTester initialConnectors={connectors} defaultProjectId={projectId} />;
}
