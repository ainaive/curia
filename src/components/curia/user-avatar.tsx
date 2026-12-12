import { cn } from "@/lib/utils";

const PALETTE = ["#4F63E6", "#0E7490", "#7C3AED", "#B45309", "#047857", "#BE185D"];

/** Initial-on-colour avatar used throughout the design (first character of the name). */
export function UserAvatar({
  name,
  size = 28,
  className,
}: {
  name: string | null | undefined;
  size?: number;
  className?: string;
}) {
  const label = (name ?? "?").trim() || "?";
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex flex-none items-center justify-center rounded-full font-semibold text-white",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        background: PALETTE[hash % PALETTE.length],
      }}
    >
      {Array.from(label)[0]}
    </span>
  );
}
