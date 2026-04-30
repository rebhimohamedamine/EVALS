import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type TraceStatusBadgeProps = {
  value: boolean | null;
  trueLabel?: string;
  falseLabel?: string;
  naLabel?: string;
};

export function TraceStatusBadge({
  value,
  trueLabel = "true",
  falseLabel = "false",
  naLabel = "N/A",
}: TraceStatusBadgeProps) {
  const label = value === true ? trueLabel : value === false ? falseLabel : naLabel;

  return (
    <Badge
      className={cn(
        "min-w-[52px] justify-center rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide",
        value === true && "bg-emerald-100 text-emerald-700",
        value === false && "bg-red-100 text-red-700",
        value === null && "bg-gray-100 text-gray-600",
      )}
    >
      {label}
    </Badge>
  );
}
