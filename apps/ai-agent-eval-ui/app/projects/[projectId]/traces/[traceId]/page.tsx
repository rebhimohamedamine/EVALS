import { redirect } from "next/navigation";

type AliasTracePageProps = {
  params: {
    projectId: string;
    traceId: string;
  };
};

export default function AliasTracePage({ params }: AliasTracePageProps) {
  redirect(`/dashboard/projects/${params.projectId}/traces/${params.traceId}`);
}
