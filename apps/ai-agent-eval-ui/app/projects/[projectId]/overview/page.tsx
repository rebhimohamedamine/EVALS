import { redirect } from "next/navigation";

type AliasOverviewPageProps = {
  params: {
    projectId: string;
  };
};

export default function AliasOverviewPage({ params }: AliasOverviewPageProps) {
  redirect(`/dashboard/projects/${params.projectId}/test-runs`);
}
