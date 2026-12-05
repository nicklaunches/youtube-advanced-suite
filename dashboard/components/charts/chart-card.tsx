import type { ReactNode } from "react";
import { SectionCard } from "@/components/layout/section-card";

/** A card around one chart: title, optional description and controls, then the chart at full width. */
export function ChartCard({
  title,
  description,
  actions,
  children,
  className,
  level,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  level?: 2 | 3;
}) {
  return (
    <SectionCard
      title={title}
      description={description}
      actions={actions}
      {...(className ? { className } : {})}
      {...(level ? { level } : {})}
      contentClassName="overflow-hidden"
    >
      {children}
    </SectionCard>
  );
}
