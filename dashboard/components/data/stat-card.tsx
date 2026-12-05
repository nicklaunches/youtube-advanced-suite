import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface StatChange {
  /** Carries its own sign and arrow (`formatChange`), so colour is never the only cue. */
  text: string;
  direction: "up" | "down" | "flat" | "none";
}

/** A change against the previous period as a soft badge: an arrow icon, the sign and the number, or a multiple. */
export function ChangeBadge({ change, className }: { change: StatChange; className?: string }) {
  const Icon =
    change.direction === "up" ? ArrowUpRightIcon : change.direction === "down" ? ArrowDownRightIcon : MinusIcon;
  const text = change.text.replace(/^[▲▼]\s*/, "");
  const multiple = /^([\d.,]+)×$/.exec(text);
  return (
    <Badge
      variant={change.direction === "up" ? "success" : change.direction === "down" ? "danger" : "secondary"}
      className={cn("tabular-nums", className)}
    >
      {change.direction === "none" ? null : <Icon aria-hidden="true" />}
      {multiple ? (
        <>
          <span aria-hidden="true">{text}</span>
          <span className="sr-only">{multiple[1]} times</span>
        </>
      ) : (
        text
      )}
    </Badge>
  );
}
