import { cn } from "@/lib/utils";

type TagPillsProps = {
  tags: string[];
  maxVisible?: number;
  className?: string;
};

export function TagPills({ tags, maxVisible = 2, className }: TagPillsProps) {
  if (tags.length === 0) {
    return null;
  }

  const visible = tags.slice(0, maxVisible);
  const overflow = tags.length - visible.length;

  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      {visible.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center rounded-md bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600"
        >
          {tag}
        </span>
      ))}
      {overflow > 0 ? (
        <span className="inline-flex items-center rounded-md bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
          +{overflow}
        </span>
      ) : null}
    </div>
  );
}
