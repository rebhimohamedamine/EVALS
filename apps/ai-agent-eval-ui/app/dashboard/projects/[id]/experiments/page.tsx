type ExperimentsPageProps = {
  params: {
    id: string;
  };
};

export default function ExperimentsPage({ params }: ExperimentsPageProps) {
  return (
    <section className="rounded-[28px] border border-dashed border-gray-200 bg-white p-10 text-center shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Experiments</p>
      <h1 className="mt-3 text-2xl font-semibold text-gray-900">No evaluation runs yet</h1>
      <p className="mx-auto mt-3 max-w-2xl text-sm leading-6 text-gray-500">
        The experiments workspace for project <span className="font-medium text-gray-700">{params.id}</span> is empty right now.
        When you are ready, we can wire this page back to real evaluation runs from the backend.
      </p>
    </section>
  );
}
