import { redirect } from "next/navigation";

type ProjectPageProps = {
  params: {
    id: string;
  };
};

export default function ProjectPage({ params }: ProjectPageProps) {
  redirect(`/dashboard/projects/${params.id}/overview`);
}