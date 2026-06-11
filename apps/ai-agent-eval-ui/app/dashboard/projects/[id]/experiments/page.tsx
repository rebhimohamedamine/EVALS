import { RepositoryExperimentsWorkspace } from "@/components/experiments/RepositoryExperimentsWorkspace";
import { fetchExperimentWorkspace } from "@/lib/api/repository-experiments";

type ExperimentsPageProps = {
  params: {
    id: string;
  };
};

export default async function ExperimentsPage({ params }: ExperimentsPageProps) {
  const data = await fetchExperimentWorkspace(params.id);

  return (
    <RepositoryExperimentsWorkspace data={data} projectId={params.id} />
  );
}
