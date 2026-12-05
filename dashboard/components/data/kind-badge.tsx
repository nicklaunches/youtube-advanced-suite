import { Badge } from "@/components/ui/badge";
import { knownKind } from "@/lib/format";

const VARIANT: Record<string, "brand" | "danger" | "secondary"> = { short: "brand", live: "danger" };

/**
 * A video's kind as Studio names it (video, short, live), the same soft badge in every table and header; nothing when
 * Studio has not said, so a table never fills with "Unknown".
 */
export function KindBadge({ kind }: { kind: string }) {
  const k = knownKind(kind);
  if (!k) return null;
  return (
    <Badge variant={VARIANT[k] ?? "secondary"} className="capitalize">
      {k}
    </Badge>
  );
}
