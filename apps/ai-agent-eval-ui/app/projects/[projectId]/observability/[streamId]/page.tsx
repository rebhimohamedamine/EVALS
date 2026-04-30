import { redirect } from "next/navigation";

type AliasObservabilityPageProps = {
  params: {
    projectId: string;
    streamId: string;
  };
  searchParams?: {
    tab?: string;
  };
};

export default function AliasObservabilityPage({
  params,
  searchParams,
}: AliasObservabilityPageProps) {
  const tabQuery = searchParams?.tab ? `?tab=${encodeURIComponent(searchParams.tab)}` : "";

  redirect(`/dashboard/projects/${params.projectId}/observability/${params.streamId}${tabQuery}`);
}
