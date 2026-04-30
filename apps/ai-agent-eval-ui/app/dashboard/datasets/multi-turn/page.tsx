import { redirect } from "next/navigation";

export default function MultiTurnDatasetsPage() {
  redirect("/dashboard/datasets?kind=multi-turn");
}
