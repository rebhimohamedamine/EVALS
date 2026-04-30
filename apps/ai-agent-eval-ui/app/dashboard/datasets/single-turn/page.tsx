import { redirect } from "next/navigation";

export default function SingleTurnDatasetsPage() {
  redirect("/dashboard/datasets?kind=single-turn");
}
