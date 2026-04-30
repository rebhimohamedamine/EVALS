import { redirect } from "next/navigation";

type AliasProjectDashboardPageProps = {
  params: {
    projectId: string;
  };
};

export default function AliasProjectDashboardPage({ params }: AliasProjectDashboardPageProps) {
  redirect(`/dashboard/projects/${params.projectId}/dashboard`);
}
