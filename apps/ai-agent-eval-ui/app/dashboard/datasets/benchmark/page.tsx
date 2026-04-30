import { redirect } from "next/navigation";

export default function BenchmarkDatasetsPage() {
  redirect("/dashboard/datasets?kind=benchmark");
}
