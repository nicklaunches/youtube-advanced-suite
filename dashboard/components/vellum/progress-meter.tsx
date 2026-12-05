"use client";

import { type ComponentProps, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface ProgressMeterProps extends Omit<ComponentProps<"div">, "children" | "role"> {
  value: number;
  max?: number;
  /** Names the meter for assistive technology. */
  label: string;
  /** Text in the chip at the end of the bar and the value read out; defaults to the rounded percentage. */
  valueText?: string;
  /** `sm` is a thin bar without the chip. */
  size?: "sm" | "default";
}

/**
 * A measured share as a bar on an inset track, with its value in a chip at the end of the fill, or just past it when the
 * fill is too short to hold the chip. The width is set through the CSSOM after mount, so the pre-rendered HTML needs no
 * style attribute.
 */
export function ProgressMeter({
  value,
  max = 100,
  label,
  valueText,
  size = "default",
  className,
  ...props
}: ProgressMeterProps) {
  const fill = useRef<HTMLDivElement>(null);
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  const pct = Math.round(share * 100);
  const text = valueText ?? `${pct}%`;

  const track = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLSpanElement>(null);
  const [narrow, setNarrow] = useState(pct < 20);

  useEffect(() => {
    fill.current?.style.setProperty("width", `${share * 100}%`);
    const el = track.current;
    const label = chip.current;
    if (!el || !label) return;
    const measure = () => {
      const pad = Number.parseFloat(getComputedStyle(el).paddingLeft) * 2 || 0;
      setNarrow((el.clientWidth - pad) * share < label.offsetWidth + 8);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [share]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a native <meter> cannot carry the fill and the value chip in every browser.
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={text}
      data-slot="progress-meter"
      data-size={size}
      ref={track}
      className={cn("relative w-full rounded-full bg-inset", size === "sm" ? "h-2" : "h-8 p-1", className)}
      {...props}
    >
      <div
        ref={fill}
        data-slot="progress-meter-fill"
        className="relative h-full w-0 rounded-full bg-linear-to-r from-brand to-chart-1 transition-[width] duration-500 motion-reduce:transition-none"
      >
        {size === "sm" ? null : (
          <span
            ref={chip}
            aria-hidden="true"
            data-narrow={narrow ? "" : undefined}
            className="absolute top-1/2 right-1 -translate-y-1/2 rounded-full bg-card px-2 py-0.5 text-[11px] leading-4 font-semibold text-card-foreground tabular-nums shadow-control data-narrow:right-auto data-narrow:left-full data-narrow:ml-1.5"
          >
            {text}
          </span>
        )}
      </div>
    </div>
  );
}
