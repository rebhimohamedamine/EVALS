import { cn } from "@/lib/utils";

type PageLoadingSkeletonProps = {
  variant?: "table" | "list";
  showHeader?: boolean;
  className?: string;
};

function SkeletonBar({
  className,
  width,
}: {
  className?: string;
  width?: string;
}) {
  return (
    <div
      className={cn("rounded bg-gray-300", className)}
      style={width ? { width } : undefined}
    />
  );
}

function TableSkeleton() {
  return (
    <div className="min-h-[calc(100vh-190px)] overflow-hidden rounded-lg border border-gray-300 bg-white">
      <div className="grid h-11 grid-cols-[1.2fr_0.7fr_0.7fr_1fr_0.8fr] gap-4 border-b border-gray-300 bg-gray-50 px-4">
        {Array.from({ length: 5 }, (_, index) => (
          <SkeletonBar
            key={index}
            className="my-auto h-3"
            width={`${60 + index * 6}%`}
          />
        ))}
      </div>
      {Array.from({ length: 14 }, (_, rowIndex) => (
        <div
          key={rowIndex}
          className="grid h-11 grid-cols-[1.2fr_0.7fr_0.7fr_1fr_0.8fr] gap-4 border-b border-gray-200 px-4 last:border-b-0"
        >
          {Array.from({ length: 5 }, (_, cellIndex) => (
            <SkeletonBar
              key={cellIndex}
              className="my-auto h-3 bg-gray-200"
              width={`${45 + ((rowIndex + cellIndex) % 4) * 12}%`}
            />
          ))}
        </div>
      ))}
      <div className="flex h-14 items-center justify-center gap-2 border-t border-gray-200">
        <SkeletonBar className="h-9 w-24 rounded-lg bg-gray-200" />
        <SkeletonBar className="h-9 w-9 rounded-lg" />
        <SkeletonBar className="h-9 w-9 rounded-lg bg-gray-200" />
        <SkeletonBar className="h-9 w-20 rounded-lg bg-gray-200" />
      </div>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="min-h-[calc(100vh-190px)] rounded-lg border border-gray-300 bg-white p-3">
      <div className="divide-y divide-gray-200">
        {Array.from({ length: 10 }, (_, index) => (
          <div key={index} className="flex min-h-16 items-center gap-3 px-2 py-3">
            <SkeletonBar className="h-10 w-10 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <SkeletonBar
                className="h-3.5"
                width={`${32 + (index % 4) * 8}%`}
              />
              <SkeletonBar
                className="h-3 bg-gray-200"
                width={`${52 + (index % 3) * 10}%`}
              />
            </div>
            <SkeletonBar className="h-8 w-20 rounded-lg bg-gray-200" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function PageLoadingSkeleton({
  variant = "table",
  showHeader = true,
  className,
}: PageLoadingSkeletonProps) {
  return (
    <div
      className={cn(
        "min-h-[calc(100vh-56px)] animate-pulse space-y-4 bg-[#F7F7F8] px-4 py-5 sm:px-6 lg:px-8",
        className,
      )}
      aria-label="Loading page"
      aria-busy="true"
    >
      {showHeader ? (
        <div className="flex h-14 items-center justify-between border-b border-gray-300 bg-white">
          <SkeletonBar className="h-4 w-36" />
          <div className="flex gap-2">
            <SkeletonBar className="h-8 w-28 rounded-lg bg-gray-200" />
            <SkeletonBar className="h-8 w-24 rounded-lg" />
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-300 bg-white p-3">
        <SkeletonBar className="h-8 w-32 rounded-full" />
        <SkeletonBar className="h-8 w-28 rounded-full bg-gray-200" />
        <SkeletonBar className="h-8 min-w-48 flex-1 rounded-full bg-gray-200" />
        <SkeletonBar className="h-8 w-24 rounded-full" />
      </div>

      {variant === "table" ? <TableSkeleton /> : <ListSkeleton />}
    </div>
  );
}
