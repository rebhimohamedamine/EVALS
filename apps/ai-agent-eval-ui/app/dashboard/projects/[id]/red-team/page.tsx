import { RedTeamWorkspace } from "@/components/red-team/RedTeamWorkspace";

type RedTeamPageProps = {
  params: {
    id: string;
  };
};

export default function RedTeamPage({ params }: RedTeamPageProps) {
  return <RedTeamWorkspace projectId={params.id} />;
}
