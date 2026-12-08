import { cn } from "@/lib/utils";
import { ERROR_TILE_COLOR, getSpanKindStyle, type SpanKind } from "./span-kind";

export function SpanKindIcon({
  kind,
  isError = false,
  size = 24,
  className,
}: {
  kind: SpanKind;
  isError?: boolean;
  size?: number;
  className?: string;
}) {
  const style = getSpanKindStyle(kind);
  const color = isError ? ERROR_TILE_COLOR : style.color;
  const glyphSize = Math.round(size * 0.54);

  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center rounded-[6px]", className)}
      style={{ width: size, height: size, backgroundColor: color }}
      aria-hidden="true"
    >
      <svg width={glyphSize} height={glyphSize} viewBox="0 0 24 24" fill="#fff">
        <path d={style.glyph} />
      </svg>
    </span>
  );
}
