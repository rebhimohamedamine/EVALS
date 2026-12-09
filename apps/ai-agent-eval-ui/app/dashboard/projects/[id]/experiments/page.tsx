import { RepositoryExperimentsWorkspace } from "@/components/experiments/RepositoryExperimentsWorkspace";
import { fetchExperimentWorkspace } from "@/lib/api/repository-experiments";
import { forwardedCookieHeader } from "@/lib/server/forwarded-session";

type ExperimentsPageProps = {
  params: {
    id: string;
  };
};

export default async function ExperimentsPage({ params }: ExperimentsPageProps) {
  const data = await fetchExperimentWorkspace(
    params.id,
    forwardedCookieHeader(),
  );

  return (
    <RepositoryExperimentsWorkspace data={data} projectId={params.id} />
  );
}
