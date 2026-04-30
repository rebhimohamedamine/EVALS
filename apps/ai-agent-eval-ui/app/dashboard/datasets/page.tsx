import Link from "next/link";
import { Database, MessagesSquare, Trophy } from "lucide-react";

const datasetTypeCards = [
  {
    title: "Single turn",
    description: "Inspect one-shot evaluation datasets and open their examples.",
    href: "/dashboard/datasets/single-turn",
    icon: Database,
  },
  {
    title: "Multi turn",
    description: "Browse conversation datasets with multiple turns per example.",
    href: "/dashboard/datasets/multi-turn",
    icon: MessagesSquare,
  },
  {
    title: "Benchmark",
    description: "Benchmark datasets. For now this includes BIRD only.",
    href: "/dashboard/datasets/benchmark",
    icon: Trophy,
  },
];

export default function DatasetsPage() {
  return (
    <div className="space-y-5">
      <section className="rounded-[28px] border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-gray-900">Datasets</h1>
        <p className="mt-2 text-sm text-gray-600">
          Choose a dataset type to manage the datasets you have created.
        </p>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        {datasetTypeCards.map((card) => {
          const Icon = card.icon;

          return (
            <Link
              key={card.title}
              href={card.href}
              className="group rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-gray-300 hover:shadow-md"
            >
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-100 text-violet-700">
                <Icon className="h-5 w-5" />
              </span>
              <h2 className="mt-4 text-lg font-semibold text-gray-900">{card.title}</h2>
              <p className="mt-2 text-sm leading-6 text-gray-600">{card.description}</p>
            </Link>
          );
        })}
      </section>
    </div>
  );
}
