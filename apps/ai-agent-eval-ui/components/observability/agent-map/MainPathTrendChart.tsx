const GRIDLINES = [100, 90, 80, 70];

/**
 * The spec asks for a weekly "% of runs on main path" series. The data layer
 * only ever computed a *daily unique-path-count* series (a different
 * metric) — there is no weekly main-path-share series anywhere yet, so this
 * renders the frame and an honest empty state instead of inventing one.
 */
export function MainPathTrendChart() {
  return (
    <article
      className="rounded-xl border"
      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }}
      data-test="agent-map-trend-chart"
    >
      <div className="border-b px-5 py-3.5" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-[15px] font-semibold" style={{ color: "var(--text)" }}>
          Main path over time
        </h2>
        <p className="text-[12.5px]" style={{ color: "var(--muted)" }}>
          % of runs on the main path, per week
        </p>
      </div>
      <div className="relative h-40 px-5 py-4">
        {GRIDLINES.map((value) => (
          <div key={value} className="flex items-center gap-2" style={{ height: "25%" }}>
            <span className="w-8 shrink-0 font-mono text-[11px]" style={{ color: "var(--muted)" }}>
              {value}%
            </span>
            <span className="h-px flex-1" style={{ backgroundColor: "var(--line)" }} aria-hidden="true" />
          </div>
        ))}
        <p
          className="absolute inset-0 flex items-center justify-center pl-10 text-[12.5px]"
          style={{ color: "var(--muted)" }}
        >
          No weekly series yet
        </p>
      </div>
    </article>
  );
}
