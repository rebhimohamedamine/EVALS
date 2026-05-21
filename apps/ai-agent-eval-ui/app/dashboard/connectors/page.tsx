import { AiConnectorTester } from "@/components/connectors/AiConnectorTester";
import { fetchEvalConnectors } from "@/lib/api/evaluation";
import type { EvalConnector } from "@/types/nocode-pipeline";

export default async function ConnectorsPage() {
  let connectors: EvalConnector[] = [];

  try {
    connectors = await fetchEvalConnectors();
  } catch {
    connectors = [];
  }

  return <AiConnectorTester initialConnectors={connectors} />;
}
